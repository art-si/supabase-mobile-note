import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const base = process.env.NOTE_REVIEW_URL || 'http://localhost:5174'
const chrome = join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe')
const browser = await chromium.launch({ executablePath: existsSync(chrome) ? chrome : undefined })
const output = 'artifacts/transfer-review'
mkdirSync(output, { recursive: true })
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const errors = []
const source = Array.from({ length: 54 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 3, i + 1, 15, 59, 59)).toISOString()
  return {
    id: 'local-day-' + i, createdAt: date, updatedAt: date, userId: 'local-device',
    content: '<p>散步日记 <strong>第 ' + (i + 1) + ' 天</strong> 🌳</p>', mood: 'happy',
    tags: ['小区散步', '家人'], images: i === 4 ? ['note-local-image://photo', 'note-local-image://second']
      : i === 5 ? ['data:image/png;base64,' + png]
      : i === 6 ? ['data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"><rect width="30" height="40" fill="#dae8dd"/></svg>')]
      : i >= 7 && i < 12 ? ['note-local-image://photo-' + i] : []
  }
})

async function device(width, rows) {
  const page = await browser.newPage({ viewport: { width, height: width === 320 ? 640 : 812 }, isMobile: true,
    hasTouch: true, reducedMotion: 'reduce', timezoneId: 'Asia/Shanghai' })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(7000)
  await page.route('**/rest/v1/rpc/get_note_cloud_access', route => route.fulfill({ json: 'login' }))
  await page.goto(base + '/#/pages/mine/index', { waitUntil: 'networkidle' })
  await page.evaluate(async ({ rows, png }) => {
    localStorage.setItem('note-local-entries', JSON.stringify({ type: 'object', data: rows }))
    if (!rows.some(row => row.images.length)) return
    const blob = await (await fetch('data:image/png;base64,' + png)).blob()
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('note-local-media', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('images')
      req.onsuccess = () => {
        const tx = req.result.transaction('images', 'readwrite')
        for (const row of rows) for (const key of row.images) {
          if (key.startsWith('note-local-image://') && !key.endsWith('missing')) tx.objectStore('images').put(blob, key)
        }
        tx.oncomplete = resolve
        tx.onerror = reject
      }
    })
  }, { rows, png })
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('.mine-page').waitFor()
  return page
}

const readRows = page => page.evaluate(() => JSON.parse(localStorage.getItem('note-local-entries')).data)
const tapRow = (page, text) => page.locator('.mine-data-row').filter({ hasText: text }).tap()
const button = page => page.locator('.note-sheet__footer .mine-backup__submit:visible')
const snap = async (page, name) => {
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
  if (await button(page).count()) {
    const rect = await button(page).boundingBox()
    assert(rect.height >= 44 && rect.y + rect.height <= page.viewportSize().height + 1)
  }
  await page.screenshot({ path: output + '/' + name + '.png' })
}
async function download(page) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page).tap()])
  assert.match(file.suggestedFilename(), /\.sgnote$/)
  await page.getByText('完成', { exact: true }).waitFor()
  const bytes = readFileSync(await file.path())
  await button(page).tap()
  await page.locator('.note-sheet__panel').waitFor({ state: 'hidden' })
  return bytes
}
async function selectFile(page, buffer) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page).tap()])
  await chooser.setFiles({ name: '换机备份.sgnote', mimeType: 'application/octet-stream', buffer })
}
async function imageBytes(page, key) {
  return page.evaluate(key => new Promise((resolve, reject) => {
    const db = indexedDB.open('note-local-media', 1)
    db.onupgradeneeded = () => db.result.createObjectStore('images')
    db.onsuccess = () => {
      const store = db.result.transaction('images').objectStore('images')
      const req = key ? store.get(key) : store.count()
      req.onsuccess = async () => resolve(key ? [...new Uint8Array(await req.result.arrayBuffer())] : req.result)
      req.onerror = reject
    }
  }), key)
}

try {
  const old = await device(375, source)
  await snap(old, 'settings')
  await tapRow(old, '导出本机记录')
  await old.getByText('导出 54 条记录').waitFor()
  await snap(old, 'all')
  const all = await download(old)
  await tapRow(old, '导出本机记录')
  await old.getByText('按日期导出').tap()
  async function pick(field, day) {
    await old.locator('.mine-date').nth(field).tap()
    if (await old.locator('.cal__title').innerText() === '2026年5月') await old.locator('[aria-label="上一个月"]').tap()
    await old.locator('.cal__cell[aria-label^="2026年4月' + day + '日"]').tap()
    await old.locator('.cal').waitFor({ state: 'hidden' })
  }
  await pick(0, 5)
  await pick(1, 4)
  await old.getByText('结束日期不能早于开始日期。').waitFor()
  await pick(1, 5)
  await old.getByText('导出 1 条记录').waitFor()
  await snap(old, 'range')
  const day = await download(old)
  const target = await device(320, [{ ...source[0], content: '保留新手机修改' }])
  await tapRow(target, '从备份导入')
  await selectFile(target, Buffer.from('这是其他应用的文件，不是备份文件。'))
  await target.getByText(/未识别到/).waitFor()
  const damaged = Buffer.from(day)
  damaged[Buffer.from(png, 'base64').length + 20] ^= 1
  await selectFile(target, damaged)
  await target.getByText('导入 1 条记录').waitFor()
  await button(target).tap()
  await target.getByText(/图片损坏/).waitFor()
  assert.equal(await imageBytes(target), 0)
  assert.equal((await readRows(target)).length, 1)
  await selectFile(target, day)
  await target.getByText('导入 1 条记录').waitFor()
  await button(target).tap()
  await target.getByText('已导入 1 条记录').waitFor()
  await button(target).tap()
  await target.locator('[aria-label="时间轴"]').tap()
  await target.locator('.tl-card').first().waitFor()
  assert.match(await target.locator('.tl-nav__title').innerText(), /2026年4月5日/)
  await target.locator('[aria-label="设置"]').tap()
  await target.locator('.mine-page').waitFor()
  await target.reload({ waitUntil: 'networkidle' })
  const photoRow = (await readRows(target)).find(row => row.id === source[4].id)
  assert.deepEqual({ ...photoRow, images: source[4].images }, source[4])
  assert.deepEqual(await imageBytes(target, photoRow.images[0]), [...Buffer.from(png, 'base64')])
  await target.locator('.mine-appearance__option').filter({ hasText: '深色' }).tap()
  await tapRow(target, '从备份导入')
  await selectFile(target, all)
  await target.getByText('导入 52 条记录').waitFor()
  await snap(target, 'preview-dark')
  await button(target).tap()
  await target.getByText('已导入 52 条记录').waitFor()
  assert.equal((await readRows(target)).find(row => row.id === source[0].id).content, '保留新手机修改')
  await button(target).tap()
  await target.reload({ waitUntil: 'networkidle' })
  await tapRow(target, '从备份导入')
  await selectFile(target, all)
  await target.getByText(/无需重复导入/).waitFor()
  assert.equal((await readRows(target)).length, 54)
  assert.equal(await imageBytes(target), 9)
  const empty = await device(440, [])
  await tapRow(empty, '导出本机记录')
  await empty.getByText(/没有可导出/).waitFor()
  await snap(empty, 'empty')
  await empty.keyboard.press('Escape')
  const partial = structuredClone(source)
  partial[7].images = ['note-local-image://missing']
  partial[7].createdAt = '2026-11-12T04:35:00.000Z'
  const legacy = await device(393, partial)
  await tapRow(legacy, '导出本机记录')
  await button(legacy).tap()
  await legacy.getByText(/2026年11月12日 12:35 · 第 1 张/).waitFor()
  await snap(legacy, 'missing')
  const incomplete = await download(legacy)
  assert.equal((await readRows(legacy))[7].images.length, 1)
  await tapRow(empty, '从备份导入')
  await selectFile(empty, incomplete)
  await empty.getByText(/导出时跳过了 1 张图片/).waitFor()
  await button(empty).tap()
  await empty.getByText('已导入 54 条记录').waitFor()
  assert.equal((await readRows(empty)).length, 54)
  assert.equal(await imageBytes(empty), 8)
  await button(empty).tap()
  await empty.reload({ waitUntil: 'networkidle' })
  const folder = resolve(output, 'folder')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '换机.sgnote'), all)
  writeFileSync(join(folder, '其他文件.txt'), 'ignore')
  await tapRow(empty, '从备份导入')
  const [picker] = await Promise.all([empty.waitForEvent('filechooser'), empty.getByText('选择文件夹扫描').tap()])
  await picker.setFiles(folder)
  await empty.locator('.mine-file').waitFor()
  assert.equal(await empty.locator('.mine-file').count(), 1)
  await empty.locator('.mine-file').tap()
  await empty.getByText(/无需重复导入/).waitFor()
  assert.deepEqual(errors, [])
  console.log('Local backup passed: all pages, same-day inclusive range, invalid range, photo rollback, reload, merge, duplicates, empty device')
} finally {
  await browser.close()
}
