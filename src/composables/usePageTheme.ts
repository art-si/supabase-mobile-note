import { computed } from 'vue'
import { useThemeStore } from '@/stores/theme'
import { useDarkMode } from './useDarkMode'
// #ifdef MP-WEIXIN
import { watch } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
// #endif

export function usePageTheme() {
  const theme = useThemeStore()
  const { isDark } = useDarkMode()

  // #ifdef MP-WEIXIN
  // The native pull-to-refresh area and status bar live outside the themed page.
  let visible = false
  function syncSystemColors(dark: boolean) {
    const background = dark ? '#000000' : '#f2f2f7'
    const fail = (error: { errMsg: string }) => console.warn('page theme update failed', error.errMsg)
    uni.setBackgroundColor({ backgroundColor: background, backgroundColorTop: background, backgroundColorBottom: background, fail })
    uni.setBackgroundTextStyle({ textStyle: dark ? 'light' : 'dark', fail })
    uni.setNavigationBarColor({ frontColor: dark ? '#ffffff' : '#000000', backgroundColor: background, fail })
  }
  onShow(() => {
    visible = true
    syncSystemColors(isDark.value)
  })
  onHide(() => { visible = false })
  watch(isDark, (dark) => { if (visible) syncSystemColors(dark) })
  // #endif

  return {
    theme,
    isDark,
    themeName: computed(() => (isDark.value ? `note-${theme.preset}-dark` : `note-${theme.preset}`)),
    themeClass: computed(() => (isDark.value ? `note-theme-${theme.preset}-dark` : `note-theme-${theme.preset}`))
  }
}
