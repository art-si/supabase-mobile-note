import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
try {
  const page = await browser.newPage({ viewport: { width: 393, height: 852 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => localStorage.setItem('note-storage-mode', JSON.stringify({type:'string',data:'local'})))
  await page.route('**/rest/v1/rpc/get_note_cloud_access', r => r.fulfill({json:'login'}))
  await page.goto('http://localhost:5173')
  await page.locator('.tl-strip').waitFor()
  const result = await page.evaluate(async () => {
    const { createAndroidBackHandler } = await import('/src/utils/androidBack.ts')
    let exits = 0
    const back = createAndroidBackHandler(async () => { exits++ })
    uni.previewImage({ urls: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhCYAAAAASUVORK5CYII='] })
    await new Promise(resolve => setTimeout(resolve, 200))
    await back()
    await new Promise(resolve => setTimeout(resolve, 100))
    const previewClosed = !document.querySelector('#u-a-p uni-swiper')
    const afterPreview = exits
    await back()
    const afterFirst = exits
    await back()
    return { previewClosed, afterPreview, afterFirst, afterSecond: exits }
  })
  assert.deepEqual(result, { previewClosed:true, afterPreview:0, afterFirst:0, afterSecond:1 })
  assert.deepEqual(errors, [])
  console.log('Passed image preview back, first-back prompt and second-back exit')
} finally { await browser.close() }
