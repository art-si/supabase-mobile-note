import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

// Run against the dev server: node scripts/verify-mobile-layout.mjs
const base = process.env.NOTE_REVIEW_URL || 'http://localhost:5174'
const harmony = process.env.NOTE_REVIEW_HARMONY === '1'
const installedChrome = join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe')
const executablePath = process.env.NOTE_BROWSER_EXECUTABLE || (existsSync(installedChrome) ? installedChrome : undefined)
const browser = await chromium.launch({ headless: true, executablePath })
const output = 'artifacts/mobile-review'
mkdirSync(output, { recursive: true })
const cases = [
  { name: 'portrait-three-button', width: 375, height: 812, top: 32, bottom: 48, left: 0, right: 0 },
  { name: 'small-phone', width: 320, height: 640, top: 24, bottom: 24, left: 0, right: 0 },
  { name: 'landscape-dark', width: 852, height: 393, top: 0, bottom: 24, left: 44, right: 28, dark: true },
  { name: 'large-text', width: 393, height: 852, top: 32, bottom: 24, left: 0, right: 0, largeText: true }
]
try {
  for (const device of cases) {
    const context = await browser.newContext({
      viewport: { width: device.width, height: device.height },
      isMobile: true, hasTouch: true,
      colorScheme: device.dark ? 'dark' : 'light', reducedMotion: 'reduce'
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(8000)
    await page.route('**/rest/v1/rpc/get_note_cloud_access', route => route.fulfill({ json: 'login' }))
    await page.goto(`${base}/#/pages/editor/index`, { waitUntil: 'networkidle', timeout: 30000 })
    await page.locator('.editor-toolbar').waitFor()
    await page.evaluate(({ top, bottom, left, right, largeText }) => {
      // The host can refresh the document insets asynchronously during page startup.
      const root = document.querySelector('.editor-page').style
      for (const [edge, value] of Object.entries({ top, bottom, left, right })) {
        root.setProperty(`--safe-area-inset-${edge}`, `${value}px`)
      }
      if (largeText) {
        const style = document.createElement('style')
        style.textContent = '.page { --note-font-body:24px; --note-font-subhead:21px; --note-font-footnote:18px; --note-font-caption:16px; }'
        document.head.append(style)
      }
    }, device)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const bounds = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON()
      return { title: box('.editor-date-title'), toolbar: box('.editor-toolbar'), body: box('.editor-paper'), width: document.documentElement.scrollWidth }
    })
    await page.screenshot({ path: `${output}/${device.name}-editor.png` })
    assert(bounds.title.y >= device.top, `${device.name}: title overlaps status bar: ${JSON.stringify(bounds)}`)
    assert(bounds.toolbar.x >= device.left, `${device.name}: toolbar overlaps left cutout`)
    assert(bounds.toolbar.right <= device.width - device.right, `${device.name}: toolbar overlaps right cutout`)
    assert(bounds.width <= device.width, `${device.name}: horizontal page overflow`)
    assert(bounds.body.y >= bounds.title.bottom, `${device.name}: editor starts behind navbar`)
    const tools = await page.locator('.editor-toolbar .editor-tool').evaluateAll(elements => elements.map(el => el.getBoundingClientRect().toJSON()))
    assert(tools.length >= 4, `${device.name}: toolbar controls did not render`)
    assert(tools.every(box => box.bottom <= device.height - device.bottom + 1), `${device.name}: controls overlap system navigation`)
    const editor = page.locator('#note-editor .ql-editor')
    await editor.fill('输入测试')
    const typingBottom = await page.evaluate(() => {
      const viewport = window.visualViewport
      Object.defineProperty(viewport, 'height', { configurable: true, value: innerHeight - Math.min(310, Math.floor(innerHeight * .44)) })
      viewport.dispatchEvent(new Event('resize'))
      return viewport.height
    })
    await page.waitForFunction(top => Math.abs(document.querySelector('.editor-toolbar').getBoundingClientRect().bottom - top) <= 1, typingBottom)
    await page.locator('[aria-label="表情"]').tap()
    await page.locator('.emoji-cell').first().waitFor()
    await page.evaluate(() => {
      const viewport = window.visualViewport
      Reflect.deleteProperty(viewport, 'height')
      viewport.dispatchEvent(new Event('resize'))
    })
    await page.waitForFunction(() => Math.abs(document.querySelector('.editor-toolbar').getBoundingClientRect().bottom - innerHeight) <= 1)
    const panel = await page.locator('.emoji-panel').boundingBox()
    const toolbar = await page.locator('.editor-toolbar').boundingBox()
    assert(panel.y >= bounds.title.bottom && Math.abs(panel.y + panel.height - toolbar.y) < 2, `${device.name}: emoji panel covers title or toolbar`)
    await page.screenshot({ path: `${output}/${device.name}-emoji.png` })
    const lastEmoji = page.locator('.emoji-cell').last()
    await lastEmoji.scrollIntoViewIfNeeded()
    const last = await lastEmoji.boundingBox()
    assert(last.y >= panel.y && last.y + last.height <= toolbar.y + 1, `${device.name}: last emoji is clipped`)
    const glyph = (await lastEmoji.textContent()).trim()
    await lastEmoji.tap()
    await page.locator('.editor-emoji').waitFor({ state: 'detached' })
    await page.waitForFunction(text => document.querySelector('#note-editor .ql-editor').textContent.includes(text), glyph)
    assert((await editor.textContent()).includes('输入测试'), `${device.name}: original text lost after emoji`)
    await editor.blur()
    await page.locator('[aria-label="整理标签"]').tap()
    await page.locator('.note-sheet__panel').waitFor()
    await page.locator('.editor-suggestion').first().tap()
    const footer = await page.locator('.note-sheet__footer .note-btn').boundingBox()
    assert(footer && footer.y + footer.height <= device.height - device.bottom + 1, `${device.name}: sheet footer overlaps system navigation`)
    await page.screenshot({ path: `${output}/${device.name}-tags.png` })
    const field = page.locator('.editor-tag-entry input').first()
    await field.focus()
    const keyboardTop = await page.evaluate(() => {
      const viewport = window.visualViewport
      Object.defineProperty(viewport, 'height', { configurable: true, value: innerHeight - 160 })
      viewport.dispatchEvent(new Event('resize'))
      return viewport.height
    })
    await page.waitForFunction(top => Math.abs(document.querySelector('.note-sheet__panel').getBoundingClientRect().bottom - top) <= 1, keyboardTop)
    const [fieldWithKeyboard, footerWithKeyboard] = await Promise.all([
      field.boundingBox(), page.locator('.note-sheet__footer .note-btn').boundingBox()
    ])
    assert(fieldWithKeyboard.y + fieldWithKeyboard.height < footerWithKeyboard.y, `${device.name}: keyboard layout obscures the field`)
    assert(footerWithKeyboard.y + footerWithKeyboard.height <= keyboardTop, `${device.name}: keyboard covers the sheet action`)
    await page.evaluate(() => {
      const viewport = window.visualViewport
      Reflect.deleteProperty(viewport, 'height')
      viewport.dispatchEvent(new Event('resize'))
    })
    await field.blur()
    await page.locator('[aria-label="关闭面板"]').tap()
    await page.locator('.note-sheet__panel').waitFor({ state: 'detached' })
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflowY), 'hidden', `${device.name}: sheet leaves scroll locked`)
    assert.deepEqual(errors, [], `${device.name}: browser runtime errors`)
    console.log(`${device.name}: layout, keyboard/emoji switching and tag sheet passed`)
    await context.close()
  }
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  await page.goto(`${base}/#/pages/editor/index`, { waitUntil: 'networkidle' })
  await page.locator('[aria-label="整理标签"]').tap()
  // Interrupt a moving sheet, cancel the gesture, then dismiss it with a full drag.
  await page.waitForFunction(() => {
    const panel = document.querySelector('.note-sheet__panel')
    return panel && new DOMMatrix(getComputedStyle(panel).transform).m42 > 20
  })
  const grip = page.locator('.note-sheet__grip')
  const touch = (kind, y) => grip.evaluate((el, { kind, y }) => {
    const point = new Touch({ identifier: 1, target: el, clientX: 196, clientY: y })
    el.dispatchEvent(new TouchEvent(kind, { bubbles: true, cancelable: true, touches: kind === 'touchstart' || kind === 'touchmove' ? [point] : [], changedTouches: [point] }))
  }, { kind, y })
  await touch('touchstart', 600)
  const before = await page.locator('.note-sheet__panel').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42)
  await touch('touchmove', 620)
  const after = await page.locator('.note-sheet__panel').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42)
  assert(Math.abs(after - before - 20) < 2, 'moving sheet does not follow the finger from its current position')
  await touch('touchcancel', 620)
  await page.waitForFunction(() => {
    const panel = document.querySelector('.note-sheet__panel')
    return panel && Math.abs(new DOMMatrix(getComputedStyle(panel).transform).m42) < 0.5
  })
  await touch('touchstart', 400)
  await touch('touchmove', 700)
  await touch('touchend', 700)
  await page.locator('.note-sheet__panel').waitFor({ state: 'detached' })
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflowY), 'hidden', 'drag dismissal leaves scroll locked')
  console.log('sheet motion: interrupted drag, touch cancellation and dismissal passed')
  await context.close()

  const photoContext = await browser.newContext({ viewport: { width: 375, height: 640 }, isMobile: true, hasTouch: true })
  const photoPage = await photoContext.newPage()
  await photoPage.goto(`${base}/#/pages/editor/index`)
  await photoPage.locator('#note-editor .ql-editor').waitFor()
  const fixtures = await photoPage.evaluate(() => [[360, 1800], [1800, 360]].map(([width, height]) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = width > height ? '#8caedf' : '#b6cdbc'
    ctx.fillRect(0, 0, width, height)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  }))
  const selectPhotos = async (button, start, count) => {
    await button.tap()
    const album = photoPage.getByRole('dialog', { name: '选择图片来源' }).getByText('从手机相册选择', { exact: true })
    await album.waitFor()
    const [chooser] = await Promise.all([photoPage.waitForEvent('filechooser'), album.tap()])
    await chooser.setFiles(Array.from({ length: count }, (_, index) => ({
      name: `photo-${start + index}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(fixtures[(start + index) % 2], 'base64')
    })))
    await photoPage.locator('.note-sheet__panel').waitFor({ state: 'detached' })
    await photoPage.waitForFunction(expected => document.querySelectorAll('.editor-media__img img').length === expected &&
      !document.querySelector('.editor-nav-btn--save').hasAttribute('disabled'), start + count)
  }
  const frameBounds = () => photoPage.evaluate(() => ['.note-navbar', '.editor-body', '.editor-toolbar'].map(selector => {
    const { left, width } = document.querySelector(selector).getBoundingClientRect()
    return [Math.round(left - window.visualViewport.offsetLeft), Math.round(width)]
  }))
  const emptyFrame = await frameBounds()
  await photoPage.locator('#note-editor .ql-editor').tap()
  const photoButton = photoPage.locator('.editor-toolbar [aria-label="添加图片"]')
  await selectPhotos(photoButton, 0, harmony ? 1 : 9)
  assert.deepEqual(await frameBounds(), emptyFrame, 'adding photos changed the editor frame')
  assert.equal(await photoPage.locator('#note-editor .ql-editor:focus').count(), 0, 'photo picker restored the editor focus')

  if (harmony) {
    // nova 13: the Web view is 741 CSS px high, but a one-photo capture spans about 921 px.
    await photoPage.setViewportSize({ width: 361, height: 921 })
    for (const top of [0, 180]) {
      await photoPage.evaluate(offsetTop => {
        const viewport = window.visualViewport
        Object.defineProperties(viewport, {
          height: { configurable: true, value: 741 },
          offsetTop: { configurable: true, value: offsetTop }
        })
        viewport.dispatchEvent(new Event('resize'))
        viewport.dispatchEvent(new Event('scroll'))
      }, top)
      const nav = await photoPage.locator('.note-navbar').boundingBox()
      const toolbar = await photoPage.locator('.editor-toolbar').boundingBox()
      const body = photoPage.locator('.editor-body')
      assert(Math.abs(nav.y - top) <= 1, 'photo picker moved the back button above the visible area')
      assert(Math.abs(toolbar.y + toolbar.height - top - 741) <= 1, 'photo picker pushed the toolbar below the visible area')
      assert.equal(await body.evaluate(el => el.scrollHeight - el.clientHeight), 0, 'a single photo created empty scroll space')
    }
    await photoPage.evaluate(() => {
      for (const key of ['height', 'offsetTop']) Reflect.deleteProperty(window.visualViewport, key)
      window.visualViewport.dispatchEvent(new Event('resize'))
    })
    await photoPage.setViewportSize({ width: 375, height: 640 })
    // Simulate ArkWeb returning a narrower, horizontally offset visual viewport with stale keyboard geometry.
    await photoPage.evaluate(() => {
      const viewport = window.visualViewport
      Object.defineProperties(viewport, {
        width: { configurable: true, value: 325 },
        offsetLeft: { configurable: true, value: 50 },
        height: { configurable: true, value: 470 }
      })
      viewport.dispatchEvent(new Event('resize'))
      viewport.dispatchEvent(new Event('scroll'))
    })
    assert.deepEqual(await frameBounds(), [[0, 325], [0, 325], [0, 325]], 'editor frame did not follow the visible viewport')
    assert.equal(await photoPage.getByRole('button', { name: '收起键盘' }).count(), 0, 'picker geometry appeared as an open keyboard')
    await photoPage.evaluate(() => {
      const viewport = window.visualViewport
      for (const key of ['width', 'offsetLeft', 'height']) Reflect.deleteProperty(viewport, key)
      viewport.dispatchEvent(new Event('resize'))
    })
    assert.deepEqual(await frameBounds(), emptyFrame, 'editor frame did not recover after the picker')
  }

  const cdp = await photoContext.newCDPSession(photoPage)
  const drag = async (x, y, dx, dy, duringDrag) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 8; step++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: x + dx * step / 8, y: y + dy * step / 8 }]
      })
    }
    const sample = duringDrag && await duringDrag()
    // Hold at the boundary before lifting so this measures a drag, not a high-velocity fling.
    if (harmony && duringDrag) await photoPage.waitForTimeout(160)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    return sample
  }
  const position = () => photoPage.evaluate(() => {
    const scroll = document.querySelector('.editor-body')
    return {
      viewportX: window.visualViewport.pageLeft,
      pageY: window.scrollY,
      widthOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyX: scroll.scrollLeft,
      bodyY: scroll.scrollTop,
      toolbarY: document.querySelector('.editor-toolbar').getBoundingClientRect().top,
      navY: document.querySelector('.note-navbar').getBoundingClientRect().top,
      firstPhotoX: document.querySelector('.editor-media__item').getBoundingClientRect().left
    }
  })
  const beforeDrag = await position()
  const swipeRegions = harmony ? ['.note-navbar', '.editor-body', '.editor-toolbar'] : ['.editor-body']
  for (const selector of swipeRegions) {
    const { y, height } = await photoPage.locator(selector).boundingBox()
    const swipeY = Math.round(y + (selector === '.editor-body' ? Math.min(140, height / 2) : height / 2))
    assert.deepEqual(await drag(280, swipeY, -240, 0, position), beforeDrag, `${selector} moved the editor during a left swipe`)
    assert.deepEqual(await drag(40, swipeY, 240, 0, position), beforeDrag, `${selector} moved the editor during a right swipe`)
  }
  if (harmony) {
    // Short content must not expose a second scrollable surface after ArkWeb returns from the picker.
    for (const [start, delta] of [[490, -250], [240, 250]]) {
      assert.deepEqual(await drag(290, start, 0, delta, position), beforeDrag, 'single photo moved into blank space')
      assert.deepEqual(await position(), beforeDrag, 'single photo stayed displaced after release')
    }
    await photoPage.screenshot({ path: `${output}/editor-photo-single.png` })
    await selectPhotos(photoButton, 1, 8)
  }
  assert.equal(beforeDrag.widthOverflow, 0, 'photos widened the page')
  assert.equal((await position()).widthOverflow, 0, 'multiple photos widened the page')
  assert.deepEqual(await position(), beforeDrag, 'adding more photos moved the editor frame')
  await drag(175, 540, 0, -260)
  await photoPage.waitForFunction(() => document.querySelector('.editor-body').scrollTop > 0 || window.scrollY > 0)
  const afterDrag = await position()
  assert(afterDrag.bodyY > 0 && afterDrag.pageY === 0, 'vertical scrolling must stay within the editor body')
  assert.equal(afterDrag.navY, beforeDrag.navY, 'date header moved with the editor')
  assert.equal(afterDrag.toolbarY, beforeDrag.toolbarY, 'toolbar moved with the editor')
  if (harmony) {
    // Scrolling past the last row must keep it above the toolbar, without revealing an empty screen.
    const body = photoPage.locator('.editor-body')
    await body.evaluate(el => { el.scrollTop = el.scrollHeight })
    const bottom = await position()
    for (const [dx, dy] of [[0, -220], [-190, 0], [190, 0]]) {
      assert.deepEqual(await drag(dx > 0 ? 70 : 280, 465, dx, dy, position), bottom, 'photo grid moved past its boundary')
    }
    const last = await photoPage.locator('.editor-media__item').last().boundingBox()
    const gap = bottom.toolbarY - (last.y + last.height)
    assert(gap >= -1 && gap < last.height, `unexpected gap after last photo: ${gap}px`)
    assert.deepEqual(await frameBounds(), emptyFrame, 'scrolling shifted the editor outside the viewport')
    console.log('Harmony photos: single-image vertical bounds and nine-image bottom and side bounds passed')
  }
  await photoPage.screenshot({ path: `${output}/editor-photos-scrolled.png` })
  await photoPage.locator('.editor-media__preview').first().tap()
  const slideFrame = photoPage.locator('uni-swiper .uni-swiper-slide-frame')
  await slideFrame.waitFor()
  const firstSlideX = await slideFrame.evaluate(el => el.getBoundingClientRect().left)
  await drag(300, 300, -245, 0)
  await photoPage.waitForFunction(before => {
    const frame = document.querySelector('uni-swiper .uni-swiper-slide-frame')
    return frame && Math.abs(frame.getBoundingClientRect().left - before) >= innerWidth - 1
  }, firstSlideX)
  await photoPage.screenshot({ path: `${output}/editor-photo-next.png` })
  await drag(55, 300, 245, 0)
  await photoPage.waitForFunction(before => {
    const frame = document.querySelector('uni-swiper .uni-swiper-slide-frame')
    return frame && Math.abs(frame.getBoundingClientRect().left - before) <= 1
  }, firstSlideX)
  await photoPage.screenshot({ path: `${output}/editor-photo-back.png` })
  await photoPage.touchscreen.tap(180, 300)
  await slideFrame.waitFor({ state: 'hidden', timeout: 4000 })
  assert.deepEqual(await frameBounds(), emptyFrame, 'preview changed the editor frame')
  await photoPage.locator('#note-editor .ql-editor').fill('预览后继续输入')
  assert.equal(await photoPage.locator('.editor-media__img img').count(), 9, 'photos lost after editing')
  await photoContext.close()
  console.log('photo editor: selection, horizontal swipe, vertical scrolling, and preview swipe passed')
} finally {
  await browser.close()
}
