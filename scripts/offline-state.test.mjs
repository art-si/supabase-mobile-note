import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as pinia from 'pinia'
import ts from 'typescript'
import * as vue from 'vue'
import * as messages from '../src/vendor/mobile-pro/supabase-errors.ts'
import * as publicError from '../src/vendor/mobile-pro/user-facing-error.ts'
import * as dates from '../src/utils/format.ts'

function load(file, modules, storage) {
  const source = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const exports = {}
  const dependencies = { vue, pinia, '@/vendor/mobile-pro/user-facing-error': publicError, ...modules }
  const uni = {
    getStorageSync: key => structuredClone(storage.get(key)),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key)
  }
  runInNewContext(code, {
    exports, uni, window: {}, setTimeout: (...args) => setTimeout(...args).unref(), clearTimeout, console,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), name)
      return dependencies[name]
    }
  })
  return exports
}

test('a late location fix cannot replace a manually chosen city or clear its pending request', async () => {
  const fix = Promise.withResolvers()
  const forecast = Promise.withResolvers()
  const city = { id: 8, name: '武汉', longitude: 114, latitude: 30, region: '湖北' }
  const storage = new Map([['note-weather', { city, report: { updatedAt: Number.MAX_VALUE } }]])
  const { useWeatherStore } = load('stores/weather', {
    '@/utils/format': dates, '@/api/supabase': messages,
    '@/api/weather': {
      isWeatherCity: () => true, isWeatherReport: () => true,
      getWeatherLocation: () => fix.promise,
      getCityWeather: () => forecast.promise
    }
  }, storage)
  const weather = useWeatherStore(pinia.createPinia())
  assert.equal(weather.fresh, false)
  const before = weather.refresh(true)
  const selected = weather.selectCity(city)
  fix.resolve({ ...city, id: -1, name: '自动定位' })
  await before
  assert.equal(weather.city.name, city.name)
  assert.equal(weather.loading, true)
  forecast.resolve({ temperature: 7, updatedAt: Date.now() })
  await selected
  assert.equal(weather.report.temperature, 7)
  assert.equal(JSON.parse(storage.get('note-weather')).city.id, city.id)
})

function cloudFixture(remote) {
  const auth = { user: { id: 'owner' }, token: 'test', ensureValidSession: async () => true, requireCloudAccess: async () => {} }
  let serial = 0
  const notes = load('api/notes', {
    '@/vendor/mobile-pro/record-id': { createRecordId: () => String(++serial) },
    '@/utils/storageMode': { getStorageMode: () => 'cloud' },
    '@/stores/auth': { useAuthStore: () => auth },
    '@/utils/richText': { htmlToPlainText: text => text },
    '@/utils/format': dates, './supabase': messages, './types': {}, './remoteNotes': remote,
    './localNoteImages': {}, './localNotes': {}, './noteImages': {}
  }, new Map())
  return { auth, notes }
}

test('a missing, mismatched or conflicting insert readback never loses a note on an empty cloud refresh', async () => {
  for (const response of [() => undefined, row => ({ ...row, id: 'different' }),
    row => ({ ...row, userId: 'another' }), row => ({ ...row, content: 'concurrent' })]) {
    let inserted
    const { auth, notes } = cloudFixture({
      createNoteBatch: async (_, rows) => { inserted = rows[0] },
      getCloudNote: async () => inserted && response(inserted),
      listNotes: async () => ({ notes: [], hasMore: false })
    })
    const first = await notes.createNote(auth.token, { content: 'local', mood: 'calm', images: [], tags: [] })
    await notes.syncNotes(auth.token)
    assert.ok(notes.syncState.error)
    assert.equal(notes.pendingNotes()[0].note.id, first.id)
    const result = await notes.listNotes(auth.token, auth.user.id)
    assert.equal(result.notes[0].content, 'local')
    assert.equal(notes.cachedNotes()[0].content, 'local')
    assert.equal(notes.pendingNotes().length, 1)
  }
})

test('matching readback accepts equivalent timestamps and does not repeat a committed write', async () => {
  let inserted, writes = 0
  const { auth, notes } = cloudFixture({
    createNoteBatch: async (_, rows) => { writes++; inserted = rows[0] },
    getCloudNote: async () => inserted && { ...inserted, createdAt: inserted.createdAt.replace('Z', '+00:00') }
  })
  notes.rememberMedia(auth.user.id, 'remote.jpg', 'note-local-image://local')
  await notes.createNote(auth.token, { content: 'saved', mood: 'calm', images: ['remote.jpg'], tags: [] })
  await notes.syncNotes(auth.token)
  assert.equal(notes.syncState.error, '')
  assert.equal(notes.pendingNotes().length, 0)
  assert.equal(writes, 1)
})

test('an edit arriving during cloud readback survives, and a late discard cannot roll it back', async () => {
  const started = Promise.withResolvers()
  const saved = Promise.withResolvers()
  const discard = Promise.withResolvers()
  let reads = 0
  const remote = {
    createNoteBatch: async () => {},
    async getCloudNote() {
      reads++
      if (reads === 1) return
      if (reads === 2) { started.resolve(); return saved.promise }
      return discard.promise
    }
  }
  const { auth, notes } = cloudFixture(remote)
  const draft = { content: 'first', images: [], tags: [], mood: 'calm' }
  const first = await notes.createNote(auth.token, draft)
  await started.promise
  notes.syncState.online = false
  await notes.updateNote(auth.token, auth.user.id, first.id, { ...draft, content: 'second' })
  saved.resolve({ ...first, updatedAt: 'new version' })
  await notes.syncNotes(auth.token)
  const [pending] = notes.pendingNotes()
  assert.equal(pending.note.content, 'second')
  assert.equal(pending.base, 'new version')
  const adopting = notes.discardPending(pending.revision, auth.token)
  await notes.updateNote(auth.token, auth.user.id, first.id, { ...draft, content: 'third' })
  discard.resolve(first)
  await adopting
  assert.equal(notes.cachedNotes()[0].content, 'third')
  assert.equal(notes.pendingNotes()[0].note.content, 'third')
})
