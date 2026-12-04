<script setup lang="ts">
import NoteNavBar from '@/components/common/NoteNavBar.vue'
import { usePageTheme } from '@/composables/usePageTheme'
import policyDocument from '@/static/privacy-policy.html?raw'
import { getSystemInsets } from '@/utils/systemInsets'
import { acceptPrivacyPolicy, requiresPrivacyConsent } from '@/utils/privacyConsent'
// #ifdef H5
import { App as NativeApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
// #endif

const { themeClass } = usePageTheme()
const { top, bottom } = getSystemInsets()
const needsConsent = requiresPrivacyConsent()
const policyContent = policyDocument
  .slice(policyDocument.indexOf('</header>') + '</header>'.length, policyDocument.indexOf('<footer>'))
  .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/, '')
  .replace(/<(\/?)(?:section)\b[^>]*>/g, '<$1div>')
  .replace(/<(\/?)(?:time)\b[^>]*>/g, '<$1span>')

function agree() {
  acceptPrivacyPolicy()
  uni.reLaunch({ url: '/pages/timeline/index' })
}

function decline() {
  // #ifdef HARMONY_SHELL
  if (window.NoteHarmony) {
    window.NoteHarmony.exitApp()
    return
  }
  // #endif
  // #ifdef H5
  if (Capacitor.getPlatform() === 'android') void NativeApp.exitApp()
  // #endif
}
</script>

<template>
  <view class="privacy" :class="themeClass" :style="{ '--note-status-inset': `${top}px`, '--note-native-bottom': `${bottom}px` }">
    <NoteNavBar title="隐私政策" :back="!needsConsent" />
    <view class="privacy__content">
      <view v-if="needsConsent" class="privacy__intro note-card">
        <text class="privacy__heading" role="heading" aria-level="1">欢迎使用时光记事</text>
        <text>请阅读《隐私政策》，了解本机记录、云端同步以及相机和位置权限的用途。您可以选择同意后继续，或退出应用。</text>
      </view>
      <rich-text class="privacy__policy note-card" :nodes="policyContent" />
    </view>
    <view v-if="needsConsent" class="privacy__actions">
      <button class="note-btn note-btn--secondary" @tap="decline">不同意并退出</button>
      <button class="note-btn note-btn--primary" @tap="agree">同意并继续</button>
    </view>
  </view>
</template>

<style scoped lang="scss">
.privacy {
  display: flex;
  min-height: 100vh;
  min-height: 100dvh;
  flex-direction: column;
  padding-top: var(--note-nav-height);
  background: var(--note-bg);
  color: var(--note-text);
}

.privacy__content {
  display: grid;
  flex: 1;
  align-content: start;
  gap: 20rpx;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 24rpx max(28rpx, var(--note-inset-right)) calc(28rpx + var(--note-inset-bottom)) max(28rpx, var(--note-inset-left));
}

.privacy__intro,
.privacy__policy {
  display: block;
  min-width: 0;
  padding: 28rpx;
  font-size: var(--note-font-subhead);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.privacy__heading {
  display: block;
  margin-bottom: 12rpx;
  font-size: var(--note-font-title1);
  font-weight: 650;
  line-height: 1.2;
}

.privacy__policy :deep(h2) {
  margin: 28rpx 0 10rpx;
  font-size: var(--note-font-headline);
  line-height: 1.35;
}

.privacy__policy :deep(p),
.privacy__policy :deep(ul) {
  margin: 0 0 16rpx;
}

.privacy__policy :deep(a) {
  color: var(--note-accent-text);
}

.privacy__actions {
  position: sticky;
  bottom: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16rpx;
  width: 100%;
  padding: 16rpx max(28rpx, var(--note-inset-right)) calc(16rpx + var(--note-inset-bottom)) max(28rpx, var(--note-inset-left));
  border-top: 1px solid var(--note-separator);
  background: var(--note-surface);
}

.privacy__actions > button {
  min-height: 44px;
}
</style>
