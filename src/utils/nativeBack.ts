import { bindWebViewBackReset, confirmRootBack, resetRootBack } from '@/vendor/mobile-pro/root-back'

/** Native back closes the current overlay or page before offering to exit. */
export function createNativeBackHandler(exitApp: () => Promise<void> | void) {
  let handling = false
  bindWebViewBackReset()
  return async () => {
    if (handling) return
    handling = true
    try {
      const closedPreview = await new Promise<boolean>(resolve => uni.closePreviewImage({
        success: () => resolve(true),
        fail: () => resolve(false)
      }))
      if (closedPreview) { resetRootBack(); return }
      if (document.querySelector('.note-sheet__scrim--on')) {
        resetRootBack()
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        return
      }
      if (getCurrentPages().length > 1) {
        resetRootBack()
        uni.navigateBack({ fail: () => {} })
        return
      }
      const cancelSearch = document.querySelector<HTMLElement>('.tl-searchbar__cancel')
      if (cancelSearch) { resetRootBack(); cancelSearch.click(); return }
      if (confirmRootBack()) await exitApp()
    } finally { handling = false }
  }
}
