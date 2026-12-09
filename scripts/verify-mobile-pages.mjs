import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const installedChrome = join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe')
const browser = await chromium.launch({ headless: true, executablePath: process.env.NOTE_BROWSER_EXECUTABLE || (existsSync(installedChrome) ? installedChrome : undefined) })
const base = process.env.NOTE_REVIEW_URL || 'http://localhost:5174'
const worstCase = process.env.NOTE_REVIEW_DATA === 'worst'
const output = 'artifacts/mobile-review'
mkdirSync(output, { recursive: true })
const devices = [
  { name: 'small-phone', width: 320, height: 640, top: 24, bottom: 48, left: 0, right: 0 },
  { name: 'portrait', width: 393, height: 852, top: 32, bottom: 48, left: 0, right: 0 },
  { name: 'landscape', width: 852, height: 393, top: 0, bottom: 24, left: 44, right: 28 }
]
try {
  for (const device of devices) {
    const context = await browser.newContext({ viewport: device, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })
    if (worstCase) await context.addInitScript(() => {
      const now = new Date().toISOString()
      const content = '项目验收资料：https://example.com/workspaces/northwind-industries-holdings/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved'
      localStorage.setItem('note-local-entries', JSON.stringify({ type: 'object', data: [{
        id: 'ui-worst-case', userId: 'local-device', content, contentText: content, mood: 'calm', images: [],
        tags: ['外出就医与家人日常安排的重要事项备忘记录', '睡眠', '🧑🏾‍⚕️复查'], createdAt: now, updatedAt: now
      }] }))
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(8000)
    await page.route('**/rest/v1/rpc/get_note_cloud_access', route => route.fulfill({ json: 'login' }))
    await page.goto(`${base}/#/pages/timeline/index`, { waitUntil: 'networkidle' })
    await page.locator('.tl-strip').waitFor()
    await page.evaluate(({ top, bottom, left, right }) => {
      for (const [edge, value] of Object.entries({ top, bottom, left, right })) document.documentElement.style.setProperty(`--safe-area-inset-${edge}`, `${value}px`)
    }, device)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const checkBars = async () => {
      const box = await page.locator('.note-tabbar__compose').boundingBox()
      assert(box && box.y + box.height <= device.height - device.bottom, `${device.name}: compose overlaps system navigation`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), device.width, `${device.name}: horizontal overflow`)
    }
    await checkBars()
    if (worstCase) {
      const tag = page.locator('.tl-card__tags .note-tag__label').first()
      await tag.waitFor()
      assert(await tag.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `${device.name}: long tag has clipped characters`)
    }
    const today = await page.locator('.tl-strip__day--today').boundingBox()
    assert(today && today.x >= device.left && today.x + today.width <= device.width - device.right, `${device.name}: today is outside date strip on initial load`)
    const navControls = await page.locator('.tl-nav .note-toolbar-action').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))
    assert(navControls.length === 4 && navControls.every(b => b.y >= device.top && b.x >= device.left && b.right <= device.width - device.right), `${device.name}: timeline header overlaps system bars`)
    await page.screenshot({ path: `${output}/${device.name}-timeline.png` })
    await page.locator('[aria-label="写一条新笔记"]').tap()
    await page.locator('.editor-toolbar').waitFor()
    await page.locator('[aria-label="修改笔记日期和时间"]').tap()
    await page.locator('.note-sheet__panel').waitFor()
    await page.screenshot({ path: `${output}/${device.name}-date.png` })
    await page.locator('[aria-label="关闭面板"]').tap()
    await page.locator('.note-sheet__panel').waitFor({ state: 'detached' })
    // Wot's semantic button listens to click; this also checks the reported back action.
    await page.locator('[aria-label="取消编辑"]').click()
    await page.locator('.tl-strip').waitFor()
    await page.locator('[aria-label="设置"]').tap()
    await page.locator('.mine-appearance').waitFor()
    await checkBars()
    const options = await page.locator('.mine-appearance__option').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))
    assert(options.length === 3 && options.every(b => b.height >= 44 && b.y === options[0].y), `${device.name}: appearance controls are misaligned`)
    const privacy = page.locator('.mine-about')
    const archive = page.locator('.mine-data-row').filter({ hasText: '回收站与编辑历史' })
    const [privacyCard, privacyRow, archiveRow] = await Promise.all([
      privacy.boundingBox(), privacy.locator('.mine-data-row').boundingBox(), archive.boundingBox()
    ])
    assert(privacyCard.height - privacyRow.height <= 2, `${device.name}: privacy card has extra vertical padding`)
    assert.equal(privacyRow.height, archiveRow.height, `${device.name}: privacy and archive use different row heights`)
    assert.equal(privacyRow.x, archiveRow.x, `${device.name}: privacy and archive rows have different horizontal insets`)
    await page.screenshot({ path: `${output}/${device.name}-mine.png`, fullPage: true })
    await privacy.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${output}/${device.name}-mine-bottom.png` })
    assert.deepEqual(errors, [], `${device.name}: runtime errors`)
    console.log(`${device.name}: timeline, date picker, back navigation and settings passed`)
    await context.close()
  }

  const context = await browser.newContext({ viewport: { width: 348, height: 620 }, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  await page.route('**/rest/v1/rpc/get_note_cloud_access', route => route.fulfill({ json: 'login' }))
  await page.goto(`${base}/#/pages/timeline/index`)
  const calendar = page.getByRole('dialog', { name: '选择要查看的日期' })
  const weather = page.getByRole('dialog', { name: '当前位置的天气' })
  await page.getByLabel('打开日历，按日期查看').tap()
  await calendar.locator('.tl-calendar-tool').filter({ hasText: '今日天气' }).tap()
  await calendar.waitFor({ state: 'detached' })
  await weather.waitFor()
  const overflowWhileWeather = await page.evaluate(() => getComputedStyle(document.body).overflowY)
  await weather.getByLabel('关闭面板').tap()
  await page.locator('.note-tabbar [aria-label="设置"]').tap()
  await page.locator('.mine-page').waitFor()
  const overflowAfterSwitch = await page.evaluate(() => getComputedStyle(document.body).overflowY)
  assert.notEqual(overflowAfterSwitch, 'hidden', 'settings inherits a scroll lock after the calendar-to-weather transition')
  assert.equal(overflowWhileWeather, 'hidden', 'weather loses its scroll lock when the calendar finishes closing')
  await page.mouse.move(174, 340)
  await page.mouse.wheel(0, 1200)
  await page.waitForFunction(() => {
    const about = document.querySelector('.mine-about')?.getBoundingClientRect()
    const tabbar = document.querySelector('.note-tabbar')?.getBoundingClientRect()
    return window.scrollY > 0 && about && tabbar && about.bottom <= tabbar.top
  })
  await page.screenshot({ path: `${output}/settings-after-sheet-switch.png` })
  console.log('settings scroll: calendar-to-weather transition and tab switch passed')
  await context.close()
} finally {
  await browser.close()
}
