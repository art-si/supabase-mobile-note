export function getNoteWindowInfo() {
  try {
    // #ifdef MP-WEIXIN
    if (typeof uni.getWindowInfo === 'function') return uni.getWindowInfo()
    // #endif
    return uni.getSystemInfoSync()
  } catch (error) {
    console.warn('[layout] window information unavailable', error)
  }
}

export function getSystemInsets() {
  const info = getNoteWindowInfo()
  const insets = info?.safeAreaInsets
  const status = Math.max(info?.statusBarHeight || 0, insets?.top ?? info?.safeArea?.top ?? 0)
  let top = status
  // #ifdef MP-WEIXIN
  // Match Pro's fallback clearance while WeChat's menu rectangle is unavailable on cold start.
  top += 48
  try {
    const menu = uni.getMenuButtonBoundingClientRect?.()
    if (menu?.height > 0 && menu.bottom > status && Number.isFinite(menu.top) && Number.isFinite(menu.bottom)) {
      top = menu.bottom + Math.max(4, menu.top - status)
    }
  } catch (error) {
    console.warn('[layout] menu position unavailable', error)
  }
  // #endif
  const bottom = insets?.bottom ?? (info?.safeArea ? info.screenHeight - info.safeArea.bottom : 0)
  return { top, bottom: Math.max(0, bottom || 0) }
}
