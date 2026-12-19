import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'

const output = '.artifacts/timeline-export'
mkdirSync(output, { recursive: true })
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
try {
  const page = await browser.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'warning') console.log(message.text()) })
  await page.addInitScript(() => {
    const save = (key, value) => localStorage.setItem(key, JSON.stringify({ type: typeof value, data: value }))
    save('note-storage-mode', 'local')
    save('note-theme', 'teal')
    save('note-appearance', 'light')
    save('note-weather', '{}')
  })
  await page.goto(process.env.NOTE_REVIEW_URL || 'http://localhost:5173')
  await page.locator('.tl-strip').waitFor()
  await page.evaluate(async () => {
    const { saveLocalNoteImage } = await import('/src/api/localNoteImages.ts')
    const { createLocalNote } = await import('/src/api/localNotes.ts')
    const { useNotesStore } = await import('/src/stores/notes.ts')
    const canvas = document.createElement('canvas'); canvas.width = 280; canvas.height = 360
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#b5d5e5'; ctx.fillRect(0, 0, 280, 360)
    ctx.fillStyle = '#007f90'; ctx.fillRect(24, 24, 232, 312)
    ctx.fillStyle = 'white'; ctx.font = '24px sans-serif'; ctx.fillText('图片完整性检查', 44, 140)
    ctx.fillStyle = '#fc8850'; ctx.fillRect(40, 280, 200, 40)
    const photo = await saveLocalNoteImage(canvas.toDataURL())
    const content = [
      '<p>晚间记录，<strong>加粗文字</strong>与表情 😊</p>',
      '<p>这是稍长的记录，检查中文换行、字间距，以及上下居中是否和页面一致。</p>',
      '<p>图片笔记</p>',
      '<p>第一段内容。</p><p>第二段内容需要完整导出。</p>',
      '<p>喝水 180ml 🥛</p>', '<p>午间休息</p>', '<p>早餐记录</p>', '<p>早起心情不错</p>', '<p>最后一条，长图必须包含我 ✅</p>'
    ]
    for (const [index, text] of content.entries()) createLocalNote({
      content: text, mood: 'calm', tags: index === 4 ? ['喝水'] : [],
      images: index === 2 ? [photo] : [], createdAt: `2026-11-13T${String(20-index).padStart(2,'0')}:00:00+08:00`
    })
    await useNotesStore().selectDay('2026-11-13')
    await useNotesStore().resolveImages(useNotesStore().dayNotes)
  })
  await page.waitForTimeout(1000)
  await page.screenshot({ path: output + '/page-before.png', fullPage: true })
  const original = await page.locator('.tl-page').evaluate(el => ({ width: el.offsetWidth, height: el.scrollHeight }))
  const downloadEvent = page.waitForEvent('download', { timeout: 60000 })
  await page.getByLabel('导出整页长截图').click()
  const download = await downloadEvent
  const file = output + '/whole-page.png'
  await download.saveAs(file)
  await page.waitForFunction(() => !document.querySelector('.tl-page--capturing'))
  const png = readFileSync(file)
  assert.equal(png.readUInt32BE(16), 786)
  assert(png.readUInt32BE(20) >= original.height * 2, 'export must include all scroll content')
  assert.equal(await page.locator('.tl-entry').count(), 9)
  // All four controls share the same touch box, center and spacing on narrow devices.
  for (const width of [320, 393, 430]) {
    await page.setViewportSize({ width, height: 852 })
    const boxes = await page.locator('.tl-nav__actions .note-toolbar-action').evaluateAll(elements => elements.map(el => {
      const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }
    }))
    assert.equal(boxes.length, 4)
    boxes.forEach((r,i) => { assert.equal(r.w,44); assert.equal(r.h,44); assert.equal(r.y,boxes[0].y); if(i) assert.equal(r.x-boxes[i-1].x,44) })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.waitForTimeout(2200)
    await page.screenshot({ path: `${output}/toolbar-${width}.png` })
    if (width === 393) await page.locator('.tl-nav').screenshot({ path: output + '/header-aligned.png' })
  }
  // Export from a scrolled page must include the top header and restore the current view.
  await page.setViewportSize({ width: 393, height: 852 })
  await page.evaluate(() => window.scrollTo(0, 350))
  await page.waitForTimeout(250)
  const scroll = await page.evaluate(() => scrollY)
  const again = page.waitForEvent('download', { timeout: 60000 })
  await page.getByLabel('导出整页长截图').click()
  await (await again).saveAs(output + '/from-scrolled.png')
  await page.waitForFunction(() => !document.querySelector('.tl-page--capturing'))
  assert.equal(await page.evaluate(() => scrollY), scroll)
  // Export must read beyond the first 20 records and leave pagination unchanged.
  const paging = await page.evaluate(async () => {
    const { createLocalNote } = await import('/src/api/localNotes.ts')
    const { useNotesStore } = await import('/src/stores/notes.ts')
    const store = useNotesStore()
    for (let i = 0; i < 21; i++) createLocalNote({ content: `分页检查 ${i}`, tags: [], images: [], mood: 'calm', createdAt: '2026-11-13T04:00:00+08:00' })
    await store.selectDay('')
    await store.refreshActive()
    const before = store.activeNotes.length
    const snapshot = await store.exportSnapshot()
    return { before, snapshot: snapshot.length, after: store.activeNotes.length, hasMore: store.hasMore }
  })
  assert.deepEqual(paging, { before: 20, snapshot: 30, after: 20, hasMore: true })
  await page.evaluate(() => window.scrollTo(0, 0))
  const paged = page.waitForEvent('download', { timeout: 60000 })
  await page.getByLabel('导出整页长截图').click()
  await (await paged).saveAs(output + '/all-30-records.png')
  await page.waitForFunction(() => !document.querySelector('.tl-page--capturing'))
  assert.equal(await page.locator('.tl-entry').count(), 20)
  const remains = await page.evaluate(async () => {
    const { useNotesStore } = await import('/src/stores/notes.ts'); return useNotesStore().hasMore
  })
  assert(remains)
  // Preserve dark appearance too.
  await page.evaluate(async () => {
    const { useThemeStore } = await import('/src/stores/theme.ts'); useThemeStore().selectAppearance('dark')
  })
  const dark = page.waitForEvent('download', { timeout: 60000 })
  await page.getByLabel('导出整页长截图').click()
  await (await dark).saveAs(output + '/dark.png')
  await page.waitForFunction(() => !document.querySelector('.tl-page--capturing'))
  // A missing photo must fail visibly and release the export control.
  await page.route('**/unreadable-export-photo.png', route => route.fulfill({ status: 404, body: '' }))
  await page.evaluate(async () => {
    const { createLocalNote } = await import('/src/api/localNotes.ts')
    const { useNotesStore } = await import('/src/stores/notes.ts')
    const path = location.origin + '/unreadable-export-photo.png'
    createLocalNote({ content: '图片故障检查', images: [path], tags: [], mood: 'calm', createdAt: '2026-11-13T22:00:00+08:00' })
    await useNotesStore().refreshActive()
    useNotesStore().imageUrls[path] = { url: path, expiresAt: Number.MAX_SAFE_INTEGER }
  })
  let unexpectedDownload = false
  page.once('download', () => { unexpectedDownload = true })
  await page.getByLabel('导出整页长截图').click()
  await page.getByText('有图片无法读取，请刷新后重新导出', { exact: true }).waitFor()
  assert(!unexpectedDownload)
  assert.equal(await page.getByLabel('导出整页长截图').getAttribute('disabled'), null)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ original, exported: [png.readUInt32BE(16), png.readUInt32BE(20)], paging, toolbar: '320/393/430 passed', errors }))
} finally { await browser.close() }
