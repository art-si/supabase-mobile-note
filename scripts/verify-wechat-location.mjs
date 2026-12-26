import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { runtimeFailure } from '../src/vendor/mobile-pro/runtime-failure.ts'
import { UserFacingError } from '../src/vendor/mobile-pro/user-facing-error.ts'

// Run against the actual WeChat output so an incorrect platform guard fails here.
const root = resolve(process.argv[2] || 'dist/build/mp-weixin')
const app = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8'))
const source = readFileSync(resolve(root, 'api/weather.js'), 'utf8')
assert.deepEqual(app.requiredPrivateInfos, ['getFuzzyLocation'])
assert(app.permission['scope.userFuzzyLocation']?.desc)
assert.equal(app.permission['scope.userLocation'], undefined)
assert.doesNotMatch(source, /\.getLocation\s*\(/)

let calls = 0
const uni = {
  getFuzzyLocation({ type, success }) {
    assert.equal(type, 'wgs84')
    calls++
    success({ latitude: 30.59312, longitude: 114.30456 })
  },
  getLocation() { assert.fail('Weather must never fall back to precise location') },
  request({ url, success }) {
    assert.match(url, /latitude=30\.59&longitude=114\.3&/)
    success({ statusCode: 200, data: { city: '武汉市' } })
  }
}
const exports = {}
runInNewContext(source, { exports, require: () => ({ index: uni, runtimeFailure, UserFacingError }), console })
const city = await exports.getWeatherLocation()
assert.equal(calls, 1)
assert.equal(city.latitude, 30.59)
assert.equal(city.longitude, 114.3)
assert.equal(city.name, '武汉市')
uni.getFuzzyLocation = ({ fail }) => fail({ errMsg: 'getFuzzyLocation:fail auth deny' })
await assert.rejects(exports.getWeatherLocation(), /手动选择城市/)
uni.getFuzzyLocation = undefined
await assert.rejects(exports.getWeatherLocation(), /手动选择城市/)
console.log('WeChat weather: fuzzy-only location, rounded coordinates and manual-city fallback passed')
