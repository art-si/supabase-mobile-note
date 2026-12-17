import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createContext, runInContext } from 'node:vm'

const root = resolve(process.argv[2] || 'dist/build/mp-weixin')
const route = 'pages/editor/index'
const temporary = ['wxfile://tmp/相片.jpg', 'http://tmp/picture.png']
const saved = ['wxfile://store/相片 1.jpg', 'http://store/picture.png']
const files = new Set(temporary)
let preview
const info = () => ({
  platform: 'android', system: 'Android 14', model: 'Test phone', language: 'zh_CN',
  windowWidth: 375, screenHeight: 812, pixelRatio: 3
})
const noop = () => {}
const wx = {
  getAppBaseInfo: info, getWindowInfo: info, getDeviceInfo: info, getSystemInfoSync: info,
  getStorageSync: () => '', setStorage: noop, removeStorageSync: noop,
  onKeyboardHeightChange: noop, getNetworkType: noop, onNetworkStatusChange: noop,
  chooseMedia({ success }) {
    success({ tempFiles: temporary.map(tempFilePath => ({ tempFilePath, size: 500 })) })
  },
  saveFile({ tempFilePath, success }) {
    // WeChat moves the file. The temporary URL is no longer usable after success.
    assert(files.delete(tempFilePath))
    const savedFilePath = saved[temporary.indexOf(tempFilePath)]
    files.add(savedFilePath)
    success({ savedFilePath })
  },
  previewImage({ current, urls }) { preview = { current, urls: [...urls] } }
}

// Run the compiled editor with its actual Uni runtime, Pinia store and photo APIs.
let app, component
const pages = []
const context = createContext({
  wx, global: {}, console, setTimeout, clearTimeout, getApp: () => app, getCurrentPages: () => pages,
  App: value => { app = value }, Component: value => { component = value }, Page: noop, Behavior: value => value
})
const modules = new Map()
function load(file) {
  if (!modules.has(file)) {
    const exports = {}
    modules.set(file, exports)
    const code = readFileSync(file, 'utf8')
    const execute = runInContext(`(function(require,exports){${code}\n})`, context, { filename: file })
    execute(name => load(resolve(dirname(file), name)), exports)
  }
  return modules.get(file)
}
load(resolve(root, 'app.js'))
app.onLaunch({ path: route, query: {} })
load(resolve(root, route + '.js'))
const page = {
  is: route, route, data: {}, properties: {}, ...component.methods,
  triggerEvent: noop, selectAllComponents: () => [],
  setData(patch, callback) { Object.assign(this.data, patch); callback?.() }
}
pages.push(page)
for (const [key, prop] of Object.entries(component.properties)) page.properties[key] = page.data[key] = prop.value
component.lifetimes.created?.call(page)
component.lifetimes.attached.call(page)
page.onLoad({})
component.lifetimes.ready?.call(page)

// Resolve generated data bindings from WXML instead of naming minified JS variables.
const markup = readFileSync(resolve(root, route + '.wxml'), 'utf8')
const [, select] = markup.match(/<note-action-sheet\b[^>]*bindselect="{{(\w+)}}"/)
const [, list] = markup.match(/<view wx:for="{{(\w+)}}"[^>]*class="editor-media__item /)
const [, image] = markup.match(/<image class="editor-media__img [^>]*src="{{item\.(\w+)}}"/)
const [, tap] = markup.match(/<button class="editor-media__preview [^>]*bindtap="{{item\.(\w+)}}"/)
page[page.data[select]]({ type: 'select', detail: { __args__: ['album'] }, target: {}, currentTarget: {} })
await wait(0)
assert.deepEqual([...files], saved)
// A later setData patch can update just one property of an existing row.
const field = (index, key) => page.data[`${list}[${index}].${key}`] ?? page.data[list][index][key]
const thumbnails = saved.map((_, i) => field(i, image))
page[field(1, tap)]({ type: 'tap', detail: {}, target: {}, currentTarget: {} })
await wait(0)
assert.deepEqual({ thumbnails, preview }, { thumbnails: saved, preview: { current: saved[1], urls: saved } })
console.log('WeChat selected photos use saved files for thumbnails and full-screen preview')
