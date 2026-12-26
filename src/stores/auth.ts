import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { useStorageModeStore } from '@/stores/storageMode'
import { normalizeSession } from '@/vendor/mobile-pro/supabase-rest'
import { syncState } from '@/api/notes'
import { createSessionTask, exchangeRefresh, needsRefresh, RefreshGrantError } from '@/vendor/mobile-pro/session-snapshot'
import { defineStore } from 'pinia'
import { accountPasswordLogin, refreshToken, signOut } from '@/api/supabase'
import { fetchCloudStorageAccess } from '@/api/storageConfig'
import { getAccountProfile, type AccountProfile } from '@/api/account'
import type { Session } from '@/api/types'
import { isLocalStorageMode } from '@/utils/storageMode'

const STORAGE_KEY = 'note-session'
const LOGIN_URL = '/pages/login/index'
const LOGIN_ROUTE = 'pages/login/index'

const renew = createSessionTask<void>()
let revision = 0
let accessCheck: { token: string; result: Promise<void> } | null = null
export const CLOUD_ACCESS_DENIED = '当前账号未获云端存储授权，请联系管理员，或继续使用本机存储。'

interface AuthState {
  session: Session | null
  profile: AccountProfile | null
  booted: boolean
  cloudAccessDenied: boolean
  cloudAccessGranted: boolean
}

function tokenExpiry(token: string): number | undefined {
  try {
    const part = token.split('.')[1]
    if (!part) return
    const encoded = part.replace(/-/g, '+').replace(/_/g, '/')
    const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')
    const decoded = typeof atob === 'function' ? atob(padded)
      : String.fromCharCode(...new Uint8Array(uni.base64ToArrayBuffer(padded)))
    const payload: unknown = JSON.parse(decoded)
    if (payload && typeof payload === 'object' && 'exp' in payload && typeof payload.exp === 'number' && Number.isFinite(payload.exp)) return payload.exp
  } catch { /* Opaque tokens use the session metadata. Server authentication remains authoritative. */ }
}

function isLoginPage() {
  const pages = getCurrentPages()
  return pages[pages.length - 1]?.route === LOGIN_ROUTE
}

function redirectToLogin() {
  if (isLoginPage()) return
  // 启动时 App 与首页可能同时触发跳转，被取消的导航会 reject，属预期，忽略即可。
  uni.reLaunch({ url: LOGIN_URL }).catch(() => {})
}

export const useAuthStore = defineStore('auth', {
  state: (): AuthState => ({
    session: null,
    profile: null,
    booted: false,
    cloudAccessDenied: false,
    cloudAccessGranted: false
  }),
  getters: {
    token: (state) => state.session?.access_token || '',
    user: (state) => state.session?.user || null,
    canUseCloud: (state) => useStorageModeStore().mode === 'cloud' && Boolean(state.session?.access_token && state.cloudAccessGranted),
    isLoggedIn: (state) => Boolean(state.session?.access_token)
  },
  actions: {
    hydrate() {
      if (this.booted) return
      const cached = uni.getStorageSync(STORAGE_KEY)
      if (cached) {
        try {
          this.session = normalizeSession(typeof cached === 'string' ? JSON.parse(cached) : cached)
        } catch {
          this.session = null
        }
      }
      try {
        const cachedProfile: unknown = uni.getStorageSync('note-account-profile')
        const value: unknown = typeof cachedProfile === 'string' && cachedProfile ? JSON.parse(cachedProfile) : cachedProfile
        if (value && typeof value === 'object' && 'userId' in value && value.userId === this.user?.id &&
          'avatar' in value && (value.avatar === null || typeof value.avatar === 'string') &&
          'nickName' in value && typeof value.nickName === 'string') {
          this.profile = { avatar: value.avatar, nickName: value.nickName }
        }
      } catch (cause) {
        console.warn('[account] unable to restore cached profile', cause)
      }
      this.booted = true
    },
    persist() {
      if (this.session) {
        uni.setStorageSync(STORAGE_KEY, JSON.stringify(this.session))
      } else {
        uni.removeStorageSync(STORAGE_KEY)
      }
    },
    clearSession(redirect = false) {
      revision++
      this.session = null
      this.profile = null
      this.cloudAccessDenied = false
      this.cloudAccessGranted = false
      this.persist()
      if (redirect) redirectToLogin()
    },
    async ensureValidSession(redirect = true) {
      if (isLocalStorageMode()) return true
      this.hydrate()
      if (this.token && !syncState.online) return true
      if (!this.token) {
        this.clearSession(redirect)
        return false
      }
      const expiresAt = tokenExpiry(this.token) ?? this.session?.expires_at
      if (!needsRefresh(expiresAt)) return true

      try {
        await this.refreshSession(redirect)
        return Boolean(this.token)
      } catch {
        return false
      }
    },
    async login(account: string, password: string) {
      const expected = ++revision
      const next = await accountPasswordLogin(account.trim(), password)
      if (revision !== expected) throw new UserFacingError('登录状态已变更，请重新登录')
      this.session = normalizeSession(next)
      this.profile = null
      this.cloudAccessDenied = false
      this.cloudAccessGranted = false
      this.persist()
      return this.session
    },
    async refreshProfile() {
      const userId = this.user?.id
      const token = this.token
      if (!userId || !token) return
      try {
        const profile = await getAccountProfile(token, userId)
        if (this.user?.id !== userId) return
        this.profile = profile
        if (profile) uni.setStorageSync('note-account-profile', JSON.stringify({ userId, ...profile }))
      } catch (cause) {
        console.warn('[account] unable to refresh profile', cause)
      }
    },
    async requireCloudAccess(): Promise<void> {
      const token = this.token
      if (!token) throw new UserFacingError('登录已过期，请重新登录')
      if (!syncState.online && this.user?.id && uni.getStorageSync('note-offline-authorized:' + this.user.id)) { this.cloudAccessGranted = true; return }
      if (accessCheck?.token === token) return accessCheck.result
      const result = (async () => {
        const access = await fetchCloudStorageAccess(token)
        if (this.token !== token) throw new UserFacingError('登录状态已变化，请重新登录')
        this.cloudAccessDenied = access === 'closed' || access === 'denied'
        this.cloudAccessGranted = access === 'allowed'
        if (this.user?.id) uni.setStorageSync('note-offline-authorized:' + this.user.id, this.cloudAccessGranted)
        if (access === 'closed') throw new UserFacingError('云端存储暂未开放，你可以继续使用本机存储。')
        if (access === 'denied') throw new UserFacingError(CLOUD_ACCESS_DENIED)
        if (access !== 'allowed') throw new UserFacingError('无法核实云端存储权限，请重新登录')
      })().finally(() => {
        if (accessCheck?.token === token) accessCheck = null
      })
      accessCheck = { token, result }
      return result
    },
    async refreshSession(redirect = true) {
      if (!this.session?.refresh_token) {
        this.clearSession(redirect)
        throw new UserFacingError('登录已过期，请重新登录')
      }

      const currentRefreshToken = this.session.refresh_token
      const expected = revision
      return renew(expected, async () => {
        try {
          const nextSession = normalizeSession(await exchangeRefresh(currentRefreshToken, refreshToken))
          if (!nextSession?.access_token) throw new UserFacingError('登录已过期，请重新登录')
          if (revision !== expected || this.session?.refresh_token !== currentRefreshToken) return
          if (nextSession.user?.id !== this.session.user.id) throw new UserFacingError('账号已变更，请重新登录')
          this.session = nextSession
          this.persist()
        } catch (error) {
          if (revision === expected && error instanceof RefreshGrantError && error.rejected) this.clearSession(redirect)
          throw error
        }
      })
    },
    async logout() {
      if (this.session?.access_token) {
        try {
          await signOut(this.session.access_token)
        } catch {
          // 远端登出失败时仍清理本地凭证。
        }
      }
      this.clearSession(true)
    }
  }
})
