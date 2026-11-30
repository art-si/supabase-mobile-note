import { labelGeneratedTimelinePng } from '@/utils/pngOrigin'

// #ifdef MP-WEIXIN
declare const wx: { env: { USER_DATA_PATH: string } }
// #endif

export class TimelineSaveError extends Error {
  constructor(message: string, public readonly reason: 'permission' | 'cancel' | 'failed' = 'failed') { super(message) }
}

/** Save the captured PNG through the current platform's file or album picker. */
export async function saveTimelineImage(path: string, filename: string, includesAi = false): Promise<'download' | 'album' | 'file'> {
  // #ifdef H5
  if (includesAi) {
    const prefix = 'data:image/png;base64,'
    if (!path.startsWith(prefix)) throw new TimelineSaveError('长图格式异常，请重新导出')
    const marked = labelGeneratedTimelinePng(uni.base64ToArrayBuffer(path.slice(prefix.length)))
    path = prefix + uni.arrayBufferToBase64(marked)
  }
  // #ifdef HARMONY_SHELL
  if (window.NoteHarmony) {
    const result = await window.NoteHarmony.savePng(path, filename)
    if (result === 'file') return 'file'
    if (result === 'cancel') throw new TimelineSaveError('已取消保存', 'cancel')
    throw new TimelineSaveError('长图保存失败，请检查设备剩余空间后重试')
  }
  // #endif
  const { Capacitor, registerPlugin } = await import('@capacitor/core')
  if (Capacitor.getPlatform() === 'android') {
    const exporter = registerPlugin<{ save(options: { dataUrl: string; filename: string }): Promise<{ destination: 'album' | 'file' }> }>('NoteImageExport')
    try { return (await exporter.save({ dataUrl: path, filename })).destination }
    catch (cause) {
      if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'CANCELLED') throw new TimelineSaveError('已取消保存', 'cancel')
      console.warn('[notes] Android image save failed', cause)
      throw new TimelineSaveError('长图保存失败，请检查设备剩余空间后重试')
    }
  }
  const blob = await fetch(path).then(response => response.blob())
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return 'download'
  // #endif

  // #ifndef H5
  let markedFile = ''
  try {
    // #ifdef MP-WEIXIN
    if (includesAi) {
      const fs = uni.getFileSystemManager()
      const bytes = await new Promise<ArrayBuffer>((resolve, reject) => fs.readFile({
        filePath: path,
        success: ({ data }) => typeof data === 'string' ? reject(new TimelineSaveError('无法读取长图，请重新导出')) : resolve(data),
        fail: reject
      }))
      const marked = labelGeneratedTimelinePng(bytes)
      markedFile = wx.env.USER_DATA_PATH + '/timeline-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10) + '.png'
      await new Promise<void>((resolve, reject) => fs.writeFile({ filePath: markedFile, data: marked, success: () => resolve(), fail: reject }))
    }
    // #endif
    await savePngToAlbum(markedFile || path)
    return 'album'
  } finally {
    if (markedFile) uni.getFileSystemManager().unlink({
      filePath: markedFile, fail: cause => console.warn('[notes] temporary export cleanup failed', cause)
    })
  }
  // #endif
}

// #ifndef H5
async function savePngToAlbum(path: string) {
  await new Promise<void>((resolve, reject) => uni.saveImageToPhotosAlbum({
    filePath: path,
    success: () => resolve(),
    fail: cause => {
      if (/auth|denied|permission/i.test(cause.errMsg || '')) reject(new TimelineSaveError('请允许保存到相册后重试', 'permission'))
      else if (/cancel/i.test(cause.errMsg || '')) reject(new TimelineSaveError('已取消保存', 'cancel'))
      else {
        console.warn('[notes] photo album save failed', cause)
        reject(new TimelineSaveError('长图保存失败，请检查设备剩余空间后重试'))
      }
    }
  }))
}
// #endif
