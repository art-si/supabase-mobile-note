import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

// Exercise the WeChat branches from the built package, without a browser or a network.
const root = resolve(process.argv[2] || 'dist/build/mp-weixin')
function load(file, uni) {
  const exports = {}
  const runtime = {
    index: uni,
    ref: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    defineStore: () => () => ({ appearance: 'auto' })
  }
  runInNewContext(readFileSync(resolve(root, file), 'utf8'), { exports, require: () => runtime })
  return exports
}

const unavailable = () => { throw new Error('cold start') }
const windowInfo = () => ({ statusBarHeight: 32, screenHeight: 812, safeArea: { top: 32, bottom: 792 } })
const uni = {
  getWindowInfo: windowInfo,
  getMenuButtonBoundingClientRect: () => ({ top: 36, height: 32, bottom: 68 })
}
const { getSystemInsets } = load('utils/systemInsets.js', uni)
assert.deepEqual({ ...getSystemInsets() }, { top: 72, bottom: 20 })
for (const readMenu of [undefined, unavailable, () => null, () => ({}), () => ({ height: 0, bottom: 0 })]) {
  uni.getMenuButtonBoundingClientRect = readMenu
  assert.deepEqual({ ...getSystemInsets() }, { top: 80, bottom: 20 })
}
uni.getWindowInfo = unavailable
assert.deepEqual({ ...getSystemInsets() }, { top: 48, bottom: 0 })
delete uni.getWindowInfo
uni.getSystemInfoSync = () => ({ statusBarHeight: 20, safeAreaInsets: { top: 24, bottom: 12 } })
assert.deepEqual({ ...getSystemInsets() }, { top: 72, bottom: 12 })

const darkMode = host => load('composables/useDarkMode.js', host).useDarkMode().isDark
assert.equal(darkMode({ getAppBaseInfo: () => ({ hostTheme: 'dark' }) }).value, true)
assert.equal(darkMode({ getSystemInfoSync: () => ({ theme: 'dark' }) }).value, true)
assert.equal(darkMode({ getAppBaseInfo: unavailable, onThemeChange: unavailable }).value, false)
let change
const theme = darkMode({ onThemeChange: callback => { change = callback } })
assert.equal(theme.value, false)
change({ theme: 'dark' })
assert.equal(theme.value, true)
console.log('WeChat window insets, menu clearance and appearance fallback passed')
