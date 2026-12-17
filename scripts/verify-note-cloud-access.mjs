import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const chrome = join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe')
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined })
const base = process.env.NOTE_REVIEW_URL || 'http://localhost:5174'
const output = '.artifacts/note-cloud-ui'
mkdirSync(output, { recursive: true })
try {
  for (const width of [393, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 852 } })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    let access = 'unavailable'
    let noteRequests = 0
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('https://*.supabase.co/**', route => {
      errors.push('Unexpected API request: ' + new URL(route.request().url()).pathname)
      return route.abort()
    })
    await page.route('**/rest/v1/sys_user?*', route => route.fulfill({ json: [] }))
    await page.route('**/rest/v1/rpc/get_note_cloud_access', route => {
      const result = route.request().headers().authorization === 'Bearer fixture-token' ? access : 'login'
      if (result === 'unavailable') return route.fulfill({ status: 404, json: { code: 'PGRST202' } })
      return route.fulfill({ json: result })
    })
    const session = {
      access_token: 'fixture-token', refresh_token: 'fixture-refresh',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'fixture-user', email: 'fixture@example.invalid' }
    }
    const signIns = []
    await page.route('**/functions/v1/check_user_status', route => {
      assert.deepEqual(route.request().postDataJSON(), { email: session.user.email })
      signIns.push('email-status')
      return route.fulfill({ json: { allowed: true } })
    })
    await page.route('**/auth/v1/token?grant_type=password', route => {
      const credentials = route.request().postDataJSON()
      assert.equal(credentials.email, session.user.email)
      signIns.push('email-password')
      if (credentials.password !== 'fixture-password') {
        return route.fulfill({ status: 400, json: { error_code: 'invalid_credentials', msg: 'Invalid login credentials' } })
      }
      return route.fulfill({ json: session })
    })
    await page.route('**/functions/v1/login-with-phone', route => {
      assert.deepEqual(route.request().postDataJSON(), { phone: '13800000000', password: 'fixture-password' })
      signIns.push('phone-password')
      return route.fulfill({ json: { session } })
    })
    await page.route('**/rest/v1/notes?*', route => {
      noteRequests++
      if (access !== 'allowed') return route.fulfill({ status: 403, json: { message: '云端访问未授权' } })
      return route.fulfill({ json: [] })
    })
    await page.addInitScript(() => {
      if (!localStorage.getItem('note-storage-mode'))
        localStorage.setItem('note-storage-mode', JSON.stringify({ type: 'string', data: 'cloud' }))
    })
    await page.goto(base + '/#/pages/login/index')
    const submit = page.locator('.login-submit:not([disabled])')
    await submit.waitFor()
    const account = page.locator('[aria-label="邮箱或手机号"] input')
    await account.fill('Fixture@Example.Invalid')
    await page.locator('[aria-label="密码"] input').fill('wrong-password')
    const fields = await page.locator('.login-input-shell').evaluateAll(shells => shells.map(shell => {
      const center = element => {
        const rect = element.getBoundingClientRect()
        return rect.top + rect.height / 2
      }
      return [...shell.querySelectorAll('.wd-input__prefix, input, .wd-input__suffix')].map(element => ({
        offset: Math.abs(center(element) - center(shell)), height: element.getBoundingClientRect().height
      }))
    }))
    assert.equal(fields.length, 2)
    for (const field of fields) {
      assert.equal(field.length, 3)
      assert(field.every(item => item.offset <= 1 && item.height >= 44), 'login text and icons should share a center and a 44px hit area')
    }
    await submit.click()
    await page.getByText('账号或密码错误', { exact: true }).waitFor().catch(async cause => {
      console.error('Sign-in trace', signIns, errors, await page.locator('.login-error').allTextContents())
      throw cause
    })
    assert.deepEqual(signIns, ['email-status', 'email-password'])
    assert.equal(noteRequests, 0)
    await page.locator('[aria-label="密码"] input').fill('fixture-password')
    await submit.click()
    await page.getByText('无法核实云端存储权限，请稍后重试', { exact: true }).waitFor()
    assert.equal(noteRequests, 0)
    access = 'denied'
    await submit.click()
    await page.getByText(/当前账号未获云端存储授权/).waitFor()
    assert.equal(noteRequests, 0, 'denied login must not read or import notes')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: output + '/denied-' + width + '.png', fullPage: true })

    access = 'allowed'
    if (width === 320) await account.fill('13800000000')
    const loadedNotes = page.waitForResponse(response =>
      response.url().includes('/rest/v1/notes?') && response.status() === 200)
    await submit.click()
    await page.locator('.tl-strip').waitFor()
    await loadedNotes
    assert.equal(signIns.at(-1), width === 320 ? 'phone-password' : 'email-password')
    assert(noteRequests > 0, 'allowed login should load timeline')
    access = 'denied'
    const previousRequests = noteRequests
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('云端存储不可用', { exact: true }).waitFor()
    await page.waitForLoadState('networkidle')
    assert.equal(noteRequests, previousRequests, 'revoked account must not access notes')
    assert.equal(await page.evaluate(() =>
      JSON.parse(localStorage.getItem('note-storage-mode')).data), 'cloud',
    'revocation must preserve the selected storage mode')
    await page.screenshot({ path: output + '/revoked-' + width + '.png', fullPage: true })
    access = 'allowed'
    const recoveredNotes = page.waitForResponse(response =>
      response.url().includes('/rest/v1/notes?') && response.status() === 200)
    const retry = page.getByRole('button', { name: '重新检查授权', exact: true })
    if (width === 320) await retry.focus()
    await Promise.all([
      recoveredNotes,
      width === 320 ? retry.press('Enter') : retry.click()
    ])
    assert(noteRequests > previousRequests, 'regranted account should recover without losing the session')
    await page.getByText('云端存储不可用', { exact: true }).waitFor({ state: 'hidden' })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: output + '/regranted-' + width + '.png', fullPage: true })
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Passed at 393px and 320px: email and phone sign-in, wrong password, missing authorization service, denied, allowed, revoked and regranted access')
} finally {
  await browser.close()
}
