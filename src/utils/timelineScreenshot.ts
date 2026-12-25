import { TimelineSaveError } from '@/api/timelineError'
// #ifdef H5
/** Capture the rendered page, including its off-screen content, without a second poster layout. */
export async function captureTimelinePage(): Promise<string> {
  const page = document.querySelector<HTMLElement>('.tl-page')
  if (!page) throw new TimelineSaveError('页面尚未准备好，请稍后重试')
  await document.fonts.ready
  await Promise.all(Array.from(page.querySelectorAll('img')).map(async image => {
    image.loading = 'eager'
    try { await image.decode() }
    catch { throw new TimelineSaveError('有图片未能加载，请刷新后重新导出') }
  }))
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  const stripOffsets = Array.from(page.querySelectorAll('.tl-strip .uni-scroll-view')).map(node => node.scrollLeft)
  const toolbarColor = getComputedStyle(page.querySelector('.note-toolbar-action') || page).color
  const width = Math.ceil(page.getBoundingClientRect().width)
  const height = Math.ceil(Math.max(page.scrollHeight, page.offsetHeight, window.innerHeight))
  const { default: html2canvas } = await import('html2canvas-pro')
  let resourceError = false
  const canvas = await html2canvas(page, {
    width, height, scale: Math.min(2, 8192 / height), scrollX: 0, scrollY: 0,
    useCORS: true, allowTaint: false, imageTimeout: 30_000, logging: false,
    onError: () => { resourceError = true },
    onclone: (doc, clone) => {
      const style = doc.createElement('style')
      style.textContent = `
        *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
        .tl-page { position: relative !important; width: ${width}px !important; height: ${height}px !important; min-height: ${height}px !important; }
        .tl-nav, .tl-searchbar { position: absolute !important; }
        .note-tabbar { position: absolute !important; bottom: 0 !important; }
        .tl-day__head { position: relative !important; top: auto !important; }
        .tl-nav__title { opacity: 1 !important; }
        .tl-nav .note-toolbar-action, .tl-nav .note-toolbar-action[disabled]:not([type]) {
          opacity: 1 !important; background: transparent !important; color: var(--note-accent) !important;
        }
        .tl-nav .note-toolbar-action * { opacity: 1 !important; color: inherit !important; }
      `
      doc.head.appendChild(style)
      clone.querySelectorAll('img').forEach(image => { image.loading = 'eager' })
      clone.querySelectorAll('.note-toolbar-action').forEach(button => button.removeAttribute('disabled'))
      clone.querySelectorAll<HTMLElement>('.note-toolbar-action, .note-toolbar-action *').forEach(node => {
        node.style.setProperty('color', toolbarColor, 'important')
        node.style.setProperty('-webkit-text-fill-color', toolbarColor, 'important')
        node.style.setProperty('opacity', '1', 'important')
      })
      clone.querySelectorAll('.tl-strip .uni-scroll-view').forEach((node, index) => { node.scrollLeft = stripOffsets[index] ?? 0 })
    }
  })
  try {
    if (resourceError) throw new TimelineSaveError('有图片未能加载，请刷新后重新导出')
    const result = canvas.toDataURL('image/png')
    if (result === 'data:,') throw new TimelineSaveError('长图生成失败，请重试')
    return result
  } finally { canvas.width = canvas.height = 0 }
}
// #endif

// #ifdef MP-WEIXIN
import { getNoteWindowInfo } from './systemInsets'

/** The native component reads the same page nodes and their measured styles. */
export async function captureMiniTimelinePage(): Promise<string> {
  const deadline = Date.now() + 30_000
  let height = 0
  while (true) {
    const rect = await new Promise<UniApp.NodeInfo | null>(resolve => uni.createSelectorQuery().select('.tl-page')
      .fields({ size: true, dataset: true }, result => resolve(Array.isArray(result) ? null : result)).exec())
    if (!rect?.height) throw new TimelineSaveError('页面尚未准备好，请稍后重试')
    height = rect.height
    if (rect.dataset?.exportReady) break
    if (Date.now() > deadline) throw new TimelineSaveError('有图片未能加载，请刷新后重新导出')
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const fontOptions = {
    scopes: ['native'], family: 'Note Icons', source: `url("data:font/ttf;base64,${__NOTE_EXPORT_FONT__}")`
  }
  await new Promise<void>((resolve, reject) => uni.loadFontFace({
    ...fontOptions,
    success: () => resolve(),
    fail: () => reject(new TimelineSaveError('长图图标加载失败，请重新打开小程序后再试'))
  }))
  const pages = getCurrentPages()
  const page = pages[pages.length - 1]
  if (!page || !('selectComponent' in page) || typeof page.selectComponent !== 'function') throw new TimelineSaveError('页面尚未准备好，请稍后重试')
  const screenshot: unknown = page.selectComponent('#timeline-screenshot')
  if (!screenshot || typeof screenshot !== 'object' || !('draw' in screenshot) || typeof screenshot.draw !== 'function'
    || !('toTempFilePath' in screenshot) || typeof screenshot.toTempFilePath !== 'function'
    || !('setData' in screenshot) || typeof screenshot.setData !== 'function') throw new TimelineSaveError('页面尚未准备好，请稍后重试')
  const pixelRatio = getNoteWindowInfo()?.pixelRatio || 1
  const scale = Math.min(1, 8192 / (height * pixelRatio))
  const setData = screenshot.setData.bind(screenshot)
  await new Promise<void>(resolve => setData({ scale }, resolve))
  try {
    await screenshot.draw()
    const path: unknown = await screenshot.toTempFilePath()
    if (typeof path === 'string' && path) return path
  } catch (cause) {
    console.warn('[notes] canvas export failed', cause)
  }
  throw new TimelineSaveError('长图绘制失败，请稍后重试')
}
// #endif
