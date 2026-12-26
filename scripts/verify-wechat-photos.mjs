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
const storage = new Map()
const localFiles = new Map()
const chat = 'wxfile://tmp/received.sgnote'
let cancelShare = false
let full = false
const fs = {
  writeFileSync(path, value) { localFiles.set(path, Buffer.from(value)) },
  appendFile({ filePath, data, success }) {
    localFiles.set(filePath, Buffer.concat([localFiles.get(filePath), Buffer.from(data)]))
    success()
  },
  readFile({ filePath, position = 0, length, success, fail }) {
    if (!localFiles.has(filePath)) return fail({ errMsg: 'file not found' })
    const data = localFiles.get(filePath).subarray(position, length ? position + length : undefined)
    success({ data: Uint8Array.from(data).buffer })
  },
  writeFile({ filePath, data, success }) { localFiles.set(filePath, Buffer.from(data)); success() },
  unlink({ filePath, success }) { localFiles.delete(filePath); success?.() }
}
const wx = {
  env: { USER_DATA_PATH: 'wxfile://usr' },
  getFileSystemManager: () => fs,
  shareFileMessage({ filePath, success, fail }) {
    if (cancelShare) return fail({ errMsg: 'shareFileMessage:fail cancel' })
    localFiles.set(chat, localFiles.get(filePath))
    success()
  },
  chooseMessageFile({ success }) { success({ tempFiles: [{ path: chat, size: localFiles.get(chat).length }] }) },
  getAppBaseInfo: info, getWindowInfo: info, getDeviceInfo: info, getSystemInfoSync: info,
  getStorageSync: key => storage.get(key) ?? '', setStorage: noop, removeStorageSync: noop,
  setStorageSync(key, value) {
    if (full && key === 'note-local-entries') throw new Error('storage quota')
    storage.set(key, value)
  },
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

// Exercise the compiled mini-program transfer code, stubbing only platform IO.
const transfer = load(resolve(root, 'api/noteTransfer.js'))
const photo = readFileSync(new URL('../src/static/brand/app-mark.png', import.meta.url))
for (const path of saved) localFiles.set(path, photo)
const records = Array.from({ length: 54 }, (_, i) => ({
  id: 'local-record-' + i, content: '<p>周末散步 🍁</p>', tags: ['散步'], mood: 'happy',
  createdAt: new Date(Date.UTC(2026, 9, i + 1)).toISOString(), updatedAt: '2026-11-28T12:00:00Z',
  images: i >= 9 ? [] : [i % 2 ? saved[0] : 'note-local-image://' + encodeURIComponent(saved[1])]
}))
assert.equal((await transfer.checkPhotos(records, noop)).length, 0)
cancelShare = true
assert.equal((await transfer.exportRecords(records, noop)).destination, 'cancel')
assert.equal(localFiles.size, 2)
cancelShare = false
assert.equal((await transfer.exportRecords(records, noop)).destination, 'chat')
assert.equal(localFiles.size, 3)
const previewFile = async () => transfer.inspectBackup(await transfer.chooseBackup())
const backup = await previewFile()
assert.equal(backup.total, 54)
assert.equal(backup.photos, 9)
full = true
await assert.rejects(transfer.importRecords(backup, noop), /存储空间不足/)
assert.equal(localFiles.size, 3)
assert.equal(storage.has('note-local-entries'), false)
full = false
await transfer.importRecords(backup, noop)
const imported = storage.get('note-local-entries')
assert.equal(imported.length, 54)
assert.equal(imported[0].content, records[0].content)
assert.equal((await previewFile()).additions.length, 0)
assert.equal(localFiles.size, 12)
for (const key of imported.flatMap(row => row.images)) {
  assert.deepEqual(localFiles.get(decodeURIComponent(key.slice('note-local-image://'.length))), photo)
}
if (process.argv[3]) {
  storage.delete('note-local-entries')
  localFiles.set(chat, readFileSync(process.argv[3]))
  const android = await previewFile()
  assert.equal(android.photos, 9)
  await transfer.importRecords(android, noop)
  assert.equal(storage.get('note-local-entries').length, 54)
  console.log('Imported Android backup in compiled WeChat code')
}
console.log('WeChat transfer passed with mocked IO: legacy paths, cancel, quota rollback, 54 records, 9 photos, duplicates')
