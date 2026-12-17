import { computed, ref } from 'vue'
import { useThemeStore } from '@/stores/theme'

function detectDark(): boolean {
  // #ifdef H5
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  // #endif
  // #ifndef H5
  try {
    const host = uni.getAppBaseInfo?.() ?? uni.getSystemInfoSync()
    return (host?.hostTheme ?? host?.theme) === 'dark'
  } catch (error) {
    // The app registers before the first page. An unavailable theme must not stop registration.
    console.warn('[theme] initial appearance unavailable', error)
    return false
  }
  // #endif
}

const systemDark = ref(detectDark())
let listening = false

function listenSystemAppearance() {
  if (listening) return
  listening = true
  // #ifdef H5
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
    systemDark.value = event.matches
  })
  // #endif
  // #ifdef MP-WEIXIN
  try {
    uni.onThemeChange?.((result: { theme: string }) => {
      systemDark.value = result.theme === 'dark'
    })
  } catch (error) {
    console.warn('[theme] system appearance listener unavailable', error)
  }
  // #endif
}

export function useDarkMode() {
  listenSystemAppearance()
  const theme = useThemeStore()
  const isDark = computed(() => {
    if (theme.appearance === 'auto') return systemDark.value
    return theme.appearance === 'dark'
  })
  return { isDark, systemDark }
}
