<script setup lang="ts">
import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { computed, ref, watch } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import NoteIcon from '@/components/common/NoteIcon.vue'
import { getUserFacingErrorMessage } from '@/api/supabase'
import { usePageTheme } from '@/composables/usePageTheme'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore, type LocalImportProgress } from '@/stores/notes'
import { useStorageModeStore } from '@/stores/storageMode'
import { getSystemInsets } from '@/utils/systemInsets'
import { privacyPolicyPath, requiresPrivacyConsent, showPrivacyPolicy } from '@/utils/privacyConsent'
// #ifdef H5
import brandMarkAsset from '@/static/favicon.svg'
// #endif
let brandMark = '/static/brand/app-mark.png'
// #ifdef H5
brandMark = brandMarkAsset
// #endif

const REMEMBERED_CREDENTIALS_KEY = 'note-login-credentials'

interface RememberedCredentials {
  account: string
  password: string
}

const { themeName, themeClass, isDark } = usePageTheme()
const auth = useAuthStore()
const notes = useNotesStore()
const storage = useStorageModeStore()
const { top: statusInset, bottom: safeBottom } = getSystemInsets()

const account = ref('')
const password = ref('')
const rememberPassword = ref(false)
const loading = ref(false)
const checking = ref(true)
const error = ref('')
const closed = computed(() => !storage.loading && !storage.configError && !storage.cloudAvailable)
const invalidField = ref<'account' | 'password' | ''>('')
const focusedField = ref<'account' | 'password' | ''>('')
const stage = ref<'login' | 'import'>('login')
const importing = computed(() => stage.value === 'import')
const importProgress = ref<LocalImportProgress | null>(null)
const importFailed = ref(false)
const showImport = computed(() => importing.value || (importFailed.value && auth.isLoggedIn))
// #ifdef H5
// Wot puts autocomplete on its wrapper. Uni's separate hint cannot see silent
// password-manager fills, so let each native input draw its own placeholder.
const loginForm = ref<{ $el: HTMLElement }>()
function syncLoginFields() {
  const form = loginForm.value?.$el
  for (const [name, model] of [['username', account], ['password', password]] as const) {
    const input = form?.querySelector<HTMLInputElement>(`[name="${name}"]`)
    if (!input || input.value === model.value) continue
    // Uni delays model-to-input updates. Sync its internal value before a render.
    input.dispatchEvent(new Event('input'))
    model.value = input.value
  }
}
watch([loginForm, loading, showImport], ([root, busy, importing], _, onCleanup) => {
  if (!root || busy || importing) return
  const form = root.$el
  for (const control of form.querySelectorAll<HTMLElement>('.login-input-control')) {
    const input = control.querySelector('input')
    const hint = control.querySelector<HTMLElement>('.uni-input-placeholder')
    if (!input || !hint) continue
    input.autocomplete = control.getAttribute('autocomplete') === 'username' ? 'username' : 'current-password'
    input.name = input.autocomplete === 'username' ? 'username' : 'password'
    input.placeholder = hint.textContent || ''
    input.setAttribute('aria-label', control.getAttribute('aria-label') || input.placeholder)
    hint.style.visibility = 'hidden'
  }
  // Focus and password visibility both make Wot render the input again.
  const reveal = form.querySelector('[autocomplete="current-password"] .wd-input__suffix')
  form.addEventListener('focus', syncLoginFields, true)
  reveal?.addEventListener('click', syncLoginFields, true)
  onCleanup(() => {
    form.removeEventListener('focus', syncLoginFields, true)
    reveal?.removeEventListener('click', syncLoginFields, true)
  })
}, { flush: 'post' })
// #endif
const buttonLabel = computed(() => {
  if (checking.value) return '正在检查云端…'
  if (loading.value) return '正在登录…'
  return showImport.value ? '继续导入' : '登录云端'
})
const importPercent = computed(() => importProgress.value?.total ? importProgress.value.completed / importProgress.value.total * 100 : 0)
const importStatus = computed(() => {
  if (importFailed.value && !loading.value) return '导入已暂停'
  if (!importProgress.value) return '正在读取本机记录…'
  if (importProgress.value.phase === 'checking') return '正在核对云端记录…'
  if (importProgress.value.phase === 'complete') return '导入完成'
  return '正在导入…'
})
watch([account, password], () => { if (invalidField.value) { invalidField.value = ''; error.value = '' } })

function parseCredentials(value: unknown): RememberedCredentials | null {
  let candidate = value
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate)
    } catch {
      return null
    }
  }
  if (!candidate || typeof candidate !== 'object') return null
  const next = candidate as Partial<RememberedCredentials>
  if (typeof next.account !== 'string' || typeof next.password !== 'string') return null
  if (!next.account.trim() || !next.password) return null
  return { account: next.account, password: next.password }
}

function restoreCredentials() {
  const remembered = parseCredentials(uni.getStorageSync(REMEMBERED_CREDENTIALS_KEY))
  if (remembered) {
    account.value = remembered.account
    password.value = remembered.password
    rememberPassword.value = true
    return
  }

  const rememberedAccount = uni.getStorageSync('note-account')
  if (typeof rememberedAccount === 'string') account.value = rememberedAccount
}

onLoad(async () => {
  if (requiresPrivacyConsent()) {
    uni.reLaunch({ url: privacyPolicyPath })
    return
  }
  loading.value = true
  try {
    await storage.initialize()
    storage.hydrate()
    if (storage.mode === 'local') {
      uni.reLaunch({ url: '/pages/timeline/index' })
      return
    }
    if (closed.value) {
      error.value = '云端存储暂未开放，你可以继续使用本机存储。'
      return
    }
    auth.hydrate()
    if (auth.isLoggedIn) {
      const valid = await auth.ensureValidSession(false)
      if (valid) {
        try {
          await finishCloudEntry()
          return
        } catch (entryError) {
          importFailed.value = importing.value && !auth.cloudAccessDenied && auth.isLoggedIn
          error.value = getUserFacingErrorMessage(entryError, '暂时无法进入云端，请重试')
        }
      }
    }
    restoreCredentials()
  } finally {
    checking.value = false
    loading.value = false
  }
})

async function finishCloudEntry() {
  await auth.requireCloudAccess()
  let message = ''
  if (uni.getStorageSync('note-pending-local-import') === 'yes') {
    stage.value = 'import'
    const result = await notes.importLocalToCloud(auth.token, auth.user?.id || '', progress => { importProgress.value = progress })
    uni.removeStorageSync('note-pending-local-import')
    message = !result.total ? '当前设备没有可导入的本机记录' : result.added
      ? `已新增 ${result.added} 条，云端已有 ${result.existing} 条`
      : `已核对，${result.existing} 条记录均已在云端`
  } else {
    uni.removeStorageSync('note-pending-local-import')
  }
  uni.reLaunch({
    url: '/pages/timeline/index',
    success: () => {
      if (message) uni.showToast({ title: message, icon: 'none', duration: 3500 })
    }
  })
}

function persistCredentials(acc: string, secret: string) {
  uni.setStorageSync('note-account', acc)
  if (rememberPassword.value) {
    uni.setStorageSync(REMEMBERED_CREDENTIALS_KEY, JSON.stringify({ account: acc, password: secret }))
  } else {
    uni.removeStorageSync(REMEMBERED_CREDENTIALS_KEY)
  }
}

function startLocalMode() {
  notes.reset()
  auth.clearSession(false)
  storage.setMode('local')
  uni.removeStorageSync('note-pending-local-import')
  uni.reLaunch({ url: '/pages/timeline/index' })
}

function clearFocus(field: 'account' | 'password') {
  if (focusedField.value === field) focusedField.value = ''
}

async function submit() {
  if (loading.value || closed.value) return
  // #ifdef H5
  syncLoginFields()
  // #endif
  error.value = ''
  invalidField.value = ''
  const continuing = importFailed.value && auth.isLoggedIn
  const acc = account.value.trim()
  if (!continuing && !acc) {
    invalidField.value = 'account'
    focusedField.value = 'account'
    error.value = '请输入邮箱或手机号'
    return
  }
  if (!continuing && !password.value) {
    invalidField.value = 'password'
    focusedField.value = 'password'
    error.value = '请输入密码'
    return
  }
  loading.value = true
  stage.value = 'login'
  try {
    if (continuing) {
      if (!await auth.ensureValidSession(false)) throw new UserFacingError('登录已过期，请重新登录后继续导入')
    } else {
      await auth.login(acc, password.value)
      persistCredentials(acc, password.value)
    }
    await finishCloudEntry()
  } catch (loginError) {
    importFailed.value = importing.value && !auth.cloudAccessDenied && auth.isLoggedIn
    if (auth.cloudAccessDenied) stage.value = 'login'
    error.value = getUserFacingErrorMessage(loginError, '登录失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

</script>

<template>
  <wd-config-provider :theme="themeName">
    <view class="page login-page" :class="[themeClass, { 'note-dark': isDark, 'login-page--import': showImport }]" :style="{ '--note-status-inset': `${statusInset}px`, '--note-safe-bottom': `${safeBottom}px` }">
      <view class="login-backdrop" aria-hidden="true">
        <image class="login-backdrop__photo" src="/static/login-timeline.jpg" mode="aspectFill" alt="" />
        <view class="login-backdrop__fade" />
      </view>
      <view class="login-shell">
        <view class="login-header">
          <view class="login-brand">
            <image class="login-mark" :src="brandMark" mode="aspectFit" aria-hidden="true" />
            <text class="login-brand__name">时光记事</text>
          </view>
          <text class="login-title" role="heading" aria-level="1">{{ showImport ? '导入本机笔记' : '登录云端' }}</text>
          <text class="login-tagline">{{ showImport ? '本机原始记录会保留。' : '在不同设备上，继续你的记录。' }}</text>
        </view>
        <view ref="loginForm" class="login-form">
          <template v-if="!showImport">
            <view class="login-field-group">
              <text class="login-field-label">账号</text>
              <view class="login-input-shell" :class="{ 'login-input-shell--error': invalidField === 'account' }">
                <wd-input v-model="account" custom-class="login-input-control" type="text" placeholder="邮箱或手机号" aria-label="邮箱或手机号" autocomplete="username" confirm-type="next" clearable :focus="focusedField === 'account'" :disabled="loading" @focus="focusedField = 'account'" @blur="clearFocus('account')" @confirm="focusedField = 'password'">
                  <template #prefix><NoteIcon name="mail" :size="18" /></template>
                </wd-input>
              </view>
              <text v-if="invalidField === 'account'" class="login-error" role="alert">{{ error }}</text>
            </view>
            <view class="login-field-group">
              <text class="login-field-label">密码</text>
              <view class="login-input-shell" :class="{ 'login-input-shell--error': invalidField === 'password' }">
                <wd-input v-model="password" custom-class="login-input-control" type="text" placeholder="请输入密码" aria-label="密码" autocomplete="current-password" confirm-type="done" show-password :focus="focusedField === 'password'" :disabled="loading" @focus="focusedField = 'password'" @blur="clearFocus('password')" @confirm="submit">
                  <template #prefix><NoteIcon name="lock" :size="18" /></template>
                </wd-input>
              </view>
              <text v-if="invalidField === 'password'" class="login-error" role="alert">{{ error }}</text>
            </view>
            <view class="login-remember-row">
              <wd-checkbox v-model="rememberPassword" class="login-remember-control" type="circle" checked-color="var(--note-accent)" :disabled="loading">记住密码</wd-checkbox>
              <text class="login-remember__hint">仅在这台设备</text>
            </view>
          </template>
          <view v-else class="login-import">
            <text class="login-import__title" role="status">{{ importStatus }}</text>
            <template v-if="importProgress">
              <view class="login-import__metrics">
                <text class="login-import__detail">{{ importProgress.completed }} / {{ importProgress.total }}</text>
                <text class="login-import__hint">条已保存</text>
              </view>
              <view class="login-import__track" role="progressbar" aria-label="本机笔记导入进度"
                :aria-valuenow="importProgress.completed" :aria-valuemax="importProgress.total || 1" aria-valuemin="0">
                <view class="login-import__fill" :style="{ transform: `scaleX(${importPercent / 100})` }" />
              </view>
            </template>
            <text v-if="importProgress?.phase === 'image'" class="login-import__hint">
              第 {{ importProgress.completed + 1 }} 条 · 图片 {{ importProgress.imageIndex }}/{{ importProgress.imageTotal }} · 上传 {{ importProgress.imagePercent }}%
            </text>
            <text class="login-import__hint">已导入的记录会自动跳过。</text>
          </view>
          <text v-if="error && !invalidField" class="login-error" role="alert">{{ error }}</text>
          <wd-button v-if="!showImport || (importFailed && !loading)" type="primary" size="large" block class="login-submit" custom-class="login-submit-control"
            :aria-busy="loading" :aria-disabled="loading || closed" :disabled="closed" :loading="loading" @click="submit">{{ buttonLabel }}</wd-button>
          <button v-if="!showImport || (importFailed && !loading)" class="login-local" hover-class="login-local--pressed"
            :hover-start-time="0" :disabled="loading" @tap="startLocalMode">
            {{ showImport ? '返回本机' : '暂不登录，使用本机' }}
          </button>
          <text v-if="!showImport" class="login-hint">本机笔记只保存在当前设备</text>
          <button v-if="!showImport" class="note-btn note-btn--plain login-privacy" @tap="showPrivacyPolicy">查看《隐私政策》</button>
        </view>
      </view>
    </view>
  </wd-config-provider>
</template>

<style scoped lang="scss">
.login-page {
  --wot-input-disabled-color: var(--note-text-2);
  --wot-input-inner-placeholder-color: var(--note-text-3);
  --wot-checkbox-unchecked-color: var(--note-text-3);
  --wot-checkbox-opacity-disabled: .76;
  position: relative;
  display: flex;
  justify-content: center;
  padding: calc(clamp(24px, 6vh, 64px) + var(--note-inset-top)) calc(40rpx + var(--note-inset-right)) calc(48rpx + var(--note-inset-bottom)) calc(40rpx + var(--note-inset-left));
  background: var(--note-bg);
}
.login-backdrop {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: clamp(320px, 57vh, 540px);
  overflow: hidden;
  pointer-events: none;
}

.login-backdrop__photo {
  --login-photo-offset: 38px;
  position: absolute;
  top: calc(-1 * var(--login-photo-offset));
  right: 0;
  width: 100%;
  height: calc(100% + var(--login-photo-offset));
  opacity: .44;
  transition: opacity var(--note-duration) var(--note-ease);
}

.login-backdrop__fade {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background:
    linear-gradient(180deg, transparent 20%, var(--note-bg) min(53%, 244px)),
    linear-gradient(96deg, var(--note-bg), var(--note-material-thick) 35%, transparent 78%),
    radial-gradient(ellipse at 92% 0%, rgba(var(--note-accent-rgb), .08), transparent 72%);
}

.login-page.note-dark .login-backdrop__photo {
  opacity: .36;
  filter: saturate(.75);
}
.login-page.login-page--import .login-backdrop__photo {
  opacity: .28;
}

.login-shell {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 400px;
}
.login-header {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 16rpx 8rpx var(--note-space-2xl);
}
.login-brand {
  display: flex;
  align-items: center;
  gap: var(--note-space-md);
  margin-bottom: var(--note-space-xl);
}
.login-brand__name {
  color: var(--note-text);
  font-size: var(--note-font-subhead);
  font-weight: 700;
  letter-spacing: .04em;
}
.login-mark {
  display: block;
  width: 52px;
  height: 52px;
  border-radius: var(--note-radius-md);
  box-shadow: 0 10px 24px rgba(0, 122, 255, .18);
}
.login-title {
  color: var(--note-text);
  font-size: max(76rpx, 38px);
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: var(--note-track-large);
}
.login-page--import .login-title {
  font-size: var(--note-font-large);
}
.login-tagline {
  margin-top: var(--note-space-sm);
  color: var(--note-text);
  color: color-mix(in srgb, var(--note-text) 80%, var(--note-bg));
  font-size: var(--note-font-subhead);
  line-height: 1.5;
}
.login-page.note-dark .login-tagline {
  color: var(--note-text);
}
.login-form {
  width: 100%;
  padding-inline: 8rpx;
}
.login-field-group + .login-field-group {
  margin-top: 28rpx;
}
.login-field-label {
  display: block;
  margin: 0 0 12rpx;
  color: var(--note-text);
  font-size: var(--note-font-footnote);
  font-weight: 600;
}
.login-input-shell {
  --wot-input-inner-height: max(44px, 1.5em);
  --wot-input-inner-color: var(--note-text);
  --wot-input-icon-margin: 0;
  border: 1rpx solid var(--note-separator);
  border-radius: var(--note-radius-md);
  background: var(--note-surface);
  transition: border-color var(--note-duration-fast) var(--note-ease), box-shadow var(--note-duration-fast) var(--note-ease);
}
.login-input-shell:focus-within {
  border-color: var(--note-accent);
  box-shadow: 0 0 0 3px var(--note-accent-soft);
}
.login-input-shell--error {
  border-color: var(--note-danger);
}
:deep(.login-input-control) {
  min-height: 52px;
  padding: 0;
  box-sizing: border-box;
  color: var(--note-text);
  background: transparent;
}
.login-input-shell :deep(.wd-input__inner) {
  min-width: 0;
  font-family: system-ui, var(--note-font-family);
  line-height: normal;
}
.login-input-shell :deep(.wd-input__inner:last-child) {
  margin-right: var(--note-space-md);
}
.login-input-shell :deep(.wd-input__prefix),
.login-input-shell :deep(.wd-input__icon),
.login-input-shell :deep(.wd-input__clear) {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
}
/* #ifdef H5 */
.login-input-shell :deep(.uni-input-input::placeholder) {
  color: var(--note-text-3);
  opacity: 1;
}
.login-input-shell :deep(.uni-input-input:-webkit-autofill) {
  -webkit-text-fill-color: var(--note-text);
  box-shadow: inset 0 0 0 100px var(--note-surface);
}
/* #endif */
.login-remember-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8rpx;
  margin-top: 16rpx;
  min-height: 44px;
}
:deep(.login-remember-control) {
  display: flex;
  align-items: center;
  min-height: 44px;
  font-size: var(--note-font-footnote);
}
.login-remember__hint, .login-hint {
  color: var(--note-text-2);
  font-size: var(--note-font-caption);
}
.login-submit {
  margin-top: 24rpx;
}
:deep(.login-submit-control) {
  min-height: 48px;
  height: 48px;
  border-radius: var(--note-radius-md);
  font-size: var(--note-font-body);
  font-weight: 600;
}
:deep(.login-submit-control:not(.is-disabled)) {
  background: var(--note-accent-finish);
  color: var(--note-accent-contrast);
  box-shadow: var(--note-shadow-accent);
}
.login-local {
  display: flex;
  justify-content: center;
  align-items: center;
  width: fit-content;
  max-width: 100%;
  min-height: 44px;
  padding: var(--note-space-xs) var(--note-space-md);
  margin: var(--note-space-lg) auto 0;
  border: 0;
  border-radius: var(--note-radius-md);
  background: transparent;
  color: var(--note-accent-text);
  font-size: var(--note-font-subhead);
  line-height: 1.4;
  text-align: center;
  touch-action: manipulation;
}
.login-local::after {
  border: 0;
}
.login-local:active:not([disabled]),
.login-local--pressed:not([disabled]) {
  background: var(--note-accent-soft);
}
.login-local:focus-visible {
  outline: 3px solid rgba(var(--note-accent-rgb), 0.48);
  outline-offset: 3px;
}
.login-hint {
  display: block;
  margin-top: var(--note-space-xs);
  text-align: center;
  line-height: 1.5;
}
.login-privacy {
  width: fit-content;
  max-width: 100%;
  margin: var(--note-space-md) auto 0;
  color: var(--note-text-2);
  font-size: var(--note-font-footnote);
  font-weight: 400;
}
.login-error {
  display: block;
  margin: 12rpx 0 0;
  color: var(--note-danger);
  font-size: var(--note-font-footnote);
  line-height: 1.5;
}
.login-import {
  display: grid;
  gap: var(--note-space-md);
  padding-block: var(--note-space-lg) var(--note-space-xs);
  border-top: 1px solid var(--note-separator);
}
.login-import__title {
  display: block;
  font-size: var(--note-font-body);
  font-weight: 500;
  color: var(--note-text-2);
}
.login-import__metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--note-space-sm);
}
.login-import__track {
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--note-fill);
}
.login-import__fill {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: var(--note-accent);
  transition: transform var(--note-duration) var(--note-ease);
}
.login-import__detail {
  display: block;
  font-size: var(--note-font-large);
  font-weight: 650;
  line-height: 1.2;
  color: var(--note-text);
  font-variant-numeric: tabular-nums;
}
.login-import__hint {
  display: block;
  color: var(--note-text-2);
  font-size: var(--note-font-footnote);
  line-height: 1.5;
}
@media (min-width: 700px) and (min-height: 700px) {
  .login-page { padding-top: calc(clamp(96px, 16vh, 152px) + var(--note-inset-top)); }
  .login-backdrop { height: min(640px, 75vh); }
}
@media (min-width: 900px) {
  .login-backdrop__photo {
    width: min(80%, 900px);
    mask-image: linear-gradient(90deg, transparent, #000 32%);
  }
}
@media (max-height: 600px) and (orientation: landscape) {
  .login-header { padding-top: 0; padding-bottom: 24rpx; }
  .login-brand { margin-bottom: 12rpx; }
  .login-mark { width: 40px; height: 40px; border-radius: 10px; }
}
</style>
