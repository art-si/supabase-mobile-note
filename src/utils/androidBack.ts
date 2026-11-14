/** Android WebView back handling, ordered from transient UI to page navigation to exit. */
export function createAndroidBackHandler(exitApp: () => Promise<void>) {
  let lastBack = 0
  let handling = false
  return async () => {
    if (handling) return
    handling = true
    try {
      const closedPreview = await new Promise<boolean>(resolve => uni.closePreviewImage({
        success: () => resolve(true),
        fail: () => resolve(false)
      }))
      if (closedPreview) { lastBack = 0; return }
      if (document.querySelector('.note-sheet__scrim--on')) {
        lastBack = 0
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        return
      }
      if (getCurrentPages().length > 1) {
        lastBack = 0
        uni.navigateBack({ fail: () => {} })
        return
      }
      const cancelSearch = document.querySelector<HTMLElement>('.tl-searchbar__cancel')
      if (cancelSearch) { lastBack = 0; cancelSearch.click(); return }
      const now = Date.now()
      if (lastBack && now - lastBack < 2000) {
        lastBack = 0
        await exitApp()
      } else {
        lastBack = now
        uni.showToast({ title: '再按一次退出应用', icon: 'none', duration: 1800 })
      }
    } finally { handling = false }
  }
}
