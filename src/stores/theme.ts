import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { noteAppearance } from '@/api/account'
import { SUPABASE_URL } from '@/api/supabase'

export const THEME_PRESETS = [
  { id: 'blue', name: '晴蓝', description: '经典明快', accent: '#006edb', accentDark: '#0a84ff' },
  { id: 'indigo', name: '靛夜', description: '沉静专注', accent: '#5856d6', accentDark: '#5e5ce6' },
  { id: 'teal', name: '青波', description: '清爽平和', accent: '#007f90', accentDark: '#40c8e0' }
] as const

export type ThemePresetId = (typeof THEME_PRESETS)[number]['id']

export const APPEARANCE_OPTIONS = [
  { id: 'auto', name: '自动' },
  { id: 'light', name: '浅色' },
  { id: 'dark', name: '深色' }
] as const

export type AppearanceMode = (typeof APPEARANCE_OPTIONS)[number]['id']

const STORAGE_KEY = 'note-theme'
const APPEARANCE_KEY = 'note-appearance'

function isThemePresetId(value: unknown): value is ThemePresetId {
  return THEME_PRESETS.some((preset) => preset.id === value)
}

function isAppearanceMode(value: unknown): value is AppearanceMode {
  return APPEARANCE_OPTIONS.some((option) => option.id === value)
}

function savedPreset(): ThemePresetId {
  try {
    const value: unknown = uni.getStorageSync(STORAGE_KEY)
    return isThemePresetId(value) ? value : 'blue'
  } catch {
    return 'blue'
  }
}

function savedAppearance(): AppearanceMode {
  try {
    const value: unknown = uni.getStorageSync(APPEARANCE_KEY)
    return isAppearanceMode(value) ? value : 'auto'
  } catch {
    return 'auto'
  }
}

type Preferences = { preset: ThemePresetId; appearance: AppearanceMode }
const defaults: Preferences = { preset: 'blue', appearance: 'auto' }

function preferences(input: unknown): Partial<Preferences> {
  const value = input as Partial<Preferences> | null
  const result: Partial<Preferences> = {}
  if (isThemePresetId(value?.preset)) result.preset = value.preset
  if (isAppearanceMode(value?.appearance)) result.appearance = value.appearance
  return result
}

function accountKey(id: string) {
  return 'note-appearance:v1:' + SUPABASE_URL + ':' + id
}

function readAccount(id: string) {
  try {
    const raw = uni.getStorageSync(accountKey(id))
    const cached = typeof raw === 'string' ? JSON.parse(raw) : raw
    return { ...defaults, ...preferences(cached), pending: preferences(cached?.pending) }
  } catch {
    return { ...defaults, pending: {} }
  }
}

export const useThemeStore = defineStore('theme', () => {
  const preset = ref(savedPreset())
  const appearance = ref(savedAppearance())
  const currentPreset = computed(() => THEME_PRESETS.find(item => item.id === preset.value) || THEME_PRESETS[0])
  let owner = ''
  let bearer = ''
  let generation = 0
  let pending: Partial<Preferences> = {}
  let running: Promise<void> | undefined

  function cacheAccount() {
    try {
      uni.setStorageSync(accountKey(owner), { preset: preset.value, appearance: appearance.value, pending })
      return true
    } catch {
      return false
    }
  }

  async function synchronize(id: string, token: string, expected: number) {
    // Merge only fields edited offline. Another device may have changed the rest.
    const remote = await noteAppearance(id, token)
    if (generation !== expected) return
    let next = { ...defaults, ...preferences(remote) }
    while (pending.preset || pending.appearance) {
      next = { ...next, ...pending }
      const saved = preferences(await noteAppearance(id, token, next))
      if (generation !== expected || saved.preset !== next.preset || saved.appearance !== next.appearance) return
      // Keep only edits that were not acknowledged, even if another edit arrived mid-request.
      if (pending.preset === saved.preset) delete pending.preset
      if (pending.appearance === saved.appearance) delete pending.appearance
      if (pending.preset || pending.appearance) cacheAccount()
    }
    preset.value = next.preset
    appearance.value = next.appearance
    cacheAccount()
  }

  function refresh() {
    if (!owner || !bearer || running) return running
    const expected = generation
    running = synchronize(owner, bearer, expected)
      .catch(() => { /* Keep the account's edits for the next foreground or network recovery. */ })
      .finally(() => { if (generation === expected) running = undefined })
    return running
  }

  function connect(userId: string, token = '') {
    if (owner !== userId || bearer !== token) {
      generation++
      running = undefined
      bearer = token
    }
    if (owner !== userId) {
      owner = userId
      const saved = owner ? readAccount(owner) : { preset: savedPreset(), appearance: savedAppearance(), pending: {} }
      pending = saved.pending
      preset.value = saved.preset
      appearance.value = saved.appearance
    }
    return refresh()
  }

  function persist(change: Partial<Preferences>) {
    if (owner) {
      pending = { ...pending, ...change }
      const saved = cacheAccount()
      void refresh()
      return saved
    }
    try {
      if (change.preset) uni.setStorageSync(STORAGE_KEY, change.preset)
      if (change.appearance) uni.setStorageSync(APPEARANCE_KEY, change.appearance)
      return true
    } catch {
      return false
    }
  }

  function selectPreset(value: ThemePresetId): boolean {
    if (!isThemePresetId(value)) return false
    if (preset.value === value) return true
    preset.value = value
    return persist({ preset: value })
  }

  function selectAppearance(value: AppearanceMode): boolean {
    if (!isAppearanceMode(value)) return false
    if (appearance.value === value) return true
    appearance.value = value
    return persist({ appearance: value })
  }

  return { preset, appearance, currentPreset, selectPreset, selectAppearance, connect }
})
