import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const base = process.env.NOTE_REVIEW_URL || 'http://localhost:5174'
const output = '.artifacts/note-theme-review'
mkdirSync(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const appearance of ['dark', 'light', 'auto']) {
    const dark = appearance !== 'light'
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
      colorScheme: appearance === 'dark' ? 'light' : 'dark', reducedMotion: 'reduce', locale: 'zh-CN'
    })
    try {
      await context.addInitScript(mode => {
        localStorage.setItem('note-appearance', mode === 'light' ? JSON.stringify({ type: 'string', data: mode }) : mode)
      }, appearance)
      await context.route('**/rest/v1/rpc/get_note_cloud_access', route => route.fulfill({ json: 'login' }))
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      const sheet = page.locator('.note-sheet__panel').last()
      const surface = dark ? 'rgb(28, 28, 30)' : 'rgb(255, 255, 255)'
      const color = (locator, property) => locator.evaluate((el, name) => getComputedStyle(el)[name], property)
      const shot = name => page.screenshot({ path: join(output, appearance + '-' + name + '.png') })
      let resumeStartup
      const startupGate = new Promise(resolve => { resumeStartup = resolve })
      const holdScripts = async route => {
        if (route.request().resourceType() === 'script') await startupGate
        await route.fallback()
      }
      await page.route('**/*', holdScripts)
      const browserColor = () => page.evaluate(() => Array.from(document.querySelectorAll('meta[name="theme-color"]'))
        .find(meta => !meta.media || matchMedia(meta.media).matches)?.content)
      const expectedBackground = dark ? 'rgb(0, 0, 0)' : 'rgb(242, 242, 247)'
      try {
        await page.goto(base, { waitUntil: 'commit' })
        const boot = page.locator('.app-boot')
        await boot.waitFor()
        assert.equal(await color(boot, 'backgroundColor'), expectedBackground, appearance + ' initial splash')
        assert.equal(await browserColor(), dark ? '#000000' : '#f2f2f7', appearance + ' browser chrome at launch')
        await shot('startup')
      } finally {
        resumeStartup()
        await page.unroute('**/*', holdScripts)
      }
      await page.locator('.tl-strip').waitFor()
      assert.equal(await color(page.locator('#app'), 'backgroundColor'), expectedBackground, appearance + ' mounted background')
      await page.locator('.note-empty').waitFor()
      const search = page.getByLabel('搜索笔记', { exact: true })
      const searchColor = await color(search, 'color')
      const searchBox = await search.boundingBox()
      assert(searchBox)
      await page.mouse.move(searchBox.x + searchBox.width / 2, searchBox.y + searchBox.height / 2)
      await page.mouse.down()
      try {
        await page.waitForFunction(() => document.querySelector('[aria-label="搜索笔记"]')?.classList.contains('button-hover'))
        assert.equal(await color(search, 'color'), searchColor, 'pressed toolbar icon must retain its theme color')
        assert.notEqual(await color(search, 'backgroundColor'), 'rgb(222, 222, 222)', 'pressed toolbar must not flash a white fill')
      } finally {
        await page.mouse.move(1, 200)
        await page.mouse.up()
      }
      await page.evaluate(async () => { (await import('/src/stores/notes.ts')).useNotesStore().refreshing = true })
      await page.locator('.tl-skeleton').waitFor()
      for (const name of ['刷新记录', '导出整页长截图']) {
        const control = page.getByLabel(name, { exact: true })
        assert(await control.getAttribute('disabled') !== null, name)
        assert.equal(await color(control, 'backgroundColor'), 'rgba(0, 0, 0, 0)', name + ' disabled background')
        assert.notEqual(await color(control, 'color'), await color(page.getByLabel('搜索笔记', { exact: true }), 'color'), name + ' disabled foreground')
        const box = await control.boundingBox()
        assert(box && box.width >= 44 && box.height >= 44, name + ' hit target')
      }
      await shot('timeline-loading')
      await page.evaluate(async () => { (await import('/src/stores/notes.ts')).useNotesStore().refreshing = false })
      await page.getByLabel('写一条新笔记', { exact: true }).click()
      await page.getByLabel('修改笔记日期和时间').click()
      await sheet.waitFor()
      assert.equal(await color(sheet, 'backgroundColor'), surface)
      await page.getByLabel('下一个月').click()
      const future = page.locator('.cal__cell[disabled]').first()
      assert.equal(await color(future, 'backgroundColor'), 'rgba(0, 0, 0, 0)')
      const mask = page.locator('.cal__time-picker .uni-picker-view-mask').first()
      assert((await color(mask, 'backgroundImage')).includes(surface), appearance + ' time-wheel mask')
      await page.getByLabel('上一个月').click()
      await shot('record-time')
      await sheet.getByText('完成', { exact: true }).click()
      for (const name of ['添加图片', '整理标签']) {
        await page.locator('.editor-toolbar').getByLabel(name).click()
        await sheet.waitFor()
        assert.equal(await color(sheet, 'backgroundColor'), surface, name)
        await sheet.getByLabel('关闭面板').click()
        await sheet.waitFor({ state: 'hidden' })
      }
      await page.getByLabel('取消编辑').click()
      await page.getByLabel('设置', { exact: true }).click()
      await page.getByRole('group', { name: '外观模式' }).waitFor()
      for (const preset of ['靛夜', '青波', '晴蓝']) {
        await page.getByLabel('主题色：' + preset).click()
        const container = page.locator('.mine-page')
        const ink = await container.evaluate(el => getComputedStyle(el).getPropertyValue('--note-accent-text').trim())
        assert(ink && ink !== 'transparent', preset)
      }
      await shot('settings')
      await page.evaluate(() => localStorage.setItem('note-storage-mode', JSON.stringify({ type: 'string', data: 'cloud' })))
      await page.goto(base + '/#/pages/login/index')
      if (!await page.locator('.login-page').count()) await page.reload()
      const submit = page.locator('.login-submit')
      const account = page.locator('[aria-label="邮箱或手机号"] input')
      await account.fill('review@example.invalid')
      await page.locator('[aria-label="密码"] input').fill('fixture-password')
      let release
      const response = new Promise(resolve => { release = resolve })
      await page.route('**/functions/v1/check_user_status', route => route.fulfill({ json: { allowed: true } }))
      await page.route('**/auth/v1/token?grant_type=password', async route => {
        await response
        await route.fulfill({ status: 400, json: { error_code: 'invalid_credentials', message: 'Invalid login credentials' } })
      })
      await submit.click()
      try {
        await page.getByText('正在登录…', { exact: true }).waitFor()
        assert.equal(await color(submit, 'opacity'), '1', 'a busy primary action must keep its label legible')
        assert.equal(await color(page.locator('.login-local'), 'backgroundColor'), 'rgba(0, 0, 0, 0)')
        await shot('sign-in-progress')
      } finally { release() }
      await page.getByText('账号或密码错误', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 393)
      assert.deepEqual(errors, [])
      console.log('Passed ' + appearance + ' timeline, calendar, editor, settings and sign-in states')
    } finally { await context.close() }
  }
} finally { await browser.close() }
