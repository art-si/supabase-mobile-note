import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const root = resolve(process.argv[2] || 'dist/build/mp-weixin')
const styles = readFileSync(resolve(root, 'app.wxss'), 'utf8')
assert.doesNotMatch(styles, /data:font\/woff2;base64/)
assert.match(styles, /data:font\/ttf;base64/)

// WeChat denies FileSystemManager.readFile on packaged assets at export time.
const capture = readFileSync(resolve(root, 'utils/timelineScreenshot.js'), 'utf8')
const font = readFileSync(new URL('../src/static/icons/note-icons.ttf', import.meta.url))
assert.ok(capture.includes(font.toString('base64')), 'The native canvas must load the bundled icon font inline')
assert.doesNotMatch(capture, /static\/icons\/note-icons\.ttf|getFileSystemManager\(\)\.readFile/)

// The native screenshot component evaluates its constants during home-page registration.
const source = readFileSync(resolve(root, 'wxcomponents/wxml2canvas/constants.js'), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText
function metrics(wx) {
  const exports = {}
  runInNewContext(code, { wx, exports })
  return [exports.SYS_PLATFORM, exports.SYS_DPR, exports.SYS_WIDTH, exports.RPX_RATIO]
}

let legacyCalls = 0
const legacy = () => {
  legacyCalls++
  return { platform: 'ios', pixelRatio: 2, windowWidth: 375 }
}
const unavailable = () => { throw new Error('system info unavailable') }
assert.deepEqual(metrics({
  getDeviceInfo: () => ({ platform: 'android' }),
  getWindowInfo: () => ({ pixelRatio: 3, windowWidth: 360 }),
  getSystemInfoSync: legacy,
}), ['android', 3, 360, 750 / 360])
assert.equal(legacyCalls, 0)
assert.deepEqual(metrics({ getSystemInfoSync: legacy }), ['ios', 2, 375, 2])
assert.deepEqual(metrics({ getWindowInfo: unavailable, getSystemInfoSync: unavailable }), ['', 1, 375, 2])
assert.deepEqual(metrics({}), ['', 1, 375, 2])
console.log('WeChat package passed font and screenshot initialization checks')
