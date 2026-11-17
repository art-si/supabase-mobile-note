export class TimelineSaveError extends Error {
  constructor(message: string, public readonly reason: 'permission' | 'cancel' | 'failed' = 'failed') { super(message) }
}

/** Browser download, Capacitor Android gallery, or Uni-app/mini-program photo album. */
export async function saveTimelineImage(path: string, filename: string): Promise<'download' | 'album' | 'file'> {
  // #ifdef H5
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
  return 'album'
  // #endif
}
