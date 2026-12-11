// #ifdef H5
import { Capacitor } from '@capacitor/core'
// #endif

export const privacyPolicyPath = '/pages/privacy/index'
const consentKey = 'note-privacy-consent'
const policyVersion = '2026-12-11'

export function requiresPrivacyConsent() {
  // #ifdef H5
  const isAndroid = Capacitor.getPlatform() === 'android'
  // #ifdef HARMONY_SHELL
  if (typeof window !== 'undefined' && window.NoteHarmony)
    return false // HarmonyOS privacy consent is handled by AppGallery privacy hosting.
  // #endif
  return isAndroid && uni.getStorageSync(consentKey) !== policyVersion
  // #endif
  // #ifndef H5
  return false
  // #endif
}

export function acceptPrivacyPolicy() {
  uni.setStorageSync(consentKey, policyVersion)
}

export function showPrivacyPolicy() {
  uni.navigateTo({ url: privacyPolicyPath })
}
