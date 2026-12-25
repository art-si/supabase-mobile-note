<script setup lang="ts">
import { nextTick, ref } from 'vue'
import NoteActionSheet from './NoteActionSheet.vue'
import NoteIcon from './NoteIcon.vue'
import { useNotesStore } from '@/stores/notes'
import { useAuthStore } from '@/stores/auth'
import { getStorageMode } from '@/utils/storageMode'
import { hasAiNoteOrigin } from '@/utils/richText'
import { saveTimelineImage, TimelineSaveError } from '@/api/timelineImageSave'
// #ifdef H5
import { captureTimelinePage } from '@/utils/timelineScreenshot'
// #endif
// #ifdef MP-WEIXIN
import { captureMiniTimelinePage } from '@/utils/timelineScreenshot'
// #endif

const props = defineProps<{ disabled: boolean }>()
const emit = defineEmits<{ capture: [active: boolean] }>()
const store = useNotesStore()
const auth = useAuthStore()
const busy = ref(false)
const permissionOpen = ref(false)

async function exportImage() {
  if (busy.value || props.disabled) return
  busy.value = true
  const mode = getStorageMode()
  const userId = auth.user?.id
  const view = JSON.stringify([store.selectedDay, store.keyword, store.filter])
  const current = () => getStorageMode() === mode && (mode !== 'cloud' || auth.user?.id === userId)
    && JSON.stringify([store.selectedDay, store.keyword, store.filter]) === view
  const original = { notes: store.notes, dayNotes: store.dayNotes, hasMore: store.hasMore }
  const urls = new Map<string, { url: string; expiresAt: number }>()
  let replaced = false
  try {
    uni.showLoading({ title: '正在读取全部记录', mask: true })
    const notes = await store.exportSnapshot()
    if (!current()) throw new TimelineSaveError('页面已切换，请重新导出')
    await store.resolveImages(notes)
    for (const path of new Set(notes.flatMap(note => note.images))) {
      const source = store.imageUrl(path)
      if (!source) throw new TimelineSaveError('有图片未能加载，请刷新后重新导出')
      // Preflight every photo; a failed photo must not silently become a blank export.
      const info = await new Promise<UniApp.GetImageInfoSuccessData>((resolve, reject) => uni.getImageInfo({
        src: source, success: resolve,
        fail: cause => { console.warn('[notes] export image unreadable', cause); reject(new TimelineSaveError('有图片无法读取，请刷新后重新导出')) }
      }))
      if (!info.width || !info.height) throw new TimelineSaveError('有图片无法读取，请刷新后重新导出')
      if (!current()) throw new TimelineSaveError('页面已切换，请重新导出')
      urls.set(path, { ...store.imageUrls[path]! })
      // #ifdef MP-WEIXIN
      // getImageInfo drops the leading slash for images bundled in the mini program.
      const url = source.startsWith('/') && !source.startsWith('//') ? source : info.path || source
      store.imageUrls[path] = { url, expiresAt: Number.MAX_SAFE_INTEGER }
      // #endif
    }
    if (!current()) throw new TimelineSaveError('页面已切换，请重新导出')
    if (store.selectedDay) store.dayNotes = notes
    else store.notes = notes
    store.hasMore = false
    replaced = true
    emit('capture', true)
    await nextTick()
    uni.showLoading({ title: '正在生成整页长图', mask: true })
    let path = ''
    // #ifdef H5
    path = await captureTimelinePage()
    // #endif
    // #ifdef MP-WEIXIN
    path = await captureMiniTimelinePage()
    // #endif
    if (!path) throw new TimelineSaveError('长图生成失败，请重试')
    if (!current()) throw new TimelineSaveError('页面已切换，请重新导出')
    const includesAi = notes.some(note => hasAiNoteOrigin(note.content))
    const destination = await saveTimelineImage(path, `时光记事-${store.selectedDay || '搜索结果'}-${Date.now()}.png`, includesAi)
    uni.hideLoading()
    uni.showToast({ title: destination === 'download' ? '整页长图已下载' : destination === 'album' ? '整页长图已保存到相册' : '整页长图已保存', icon: 'none' })
  } catch (cause) {
    uni.hideLoading()
    console.warn('[notes] timeline export failed', cause)
    if (cause instanceof TimelineSaveError && cause.reason === 'permission') permissionOpen.value = true
    else if (!(cause instanceof TimelineSaveError && cause.reason === 'cancel')) uni.showToast({
      title: cause instanceof TimelineSaveError ? cause.message : '导出失败，请检查网络或设备空间后重试', icon: 'none', duration: 3000
    })
  } finally {
    if (current()) {
      if (replaced) Object.assign(store, original)
      for (const [path, cached] of urls) store.imageUrls[path] = cached
    }
    emit('capture', false)
    busy.value = false
  }
}

function openAlbumSettings() {
  // #ifndef H5
  uni.openSetting({ fail: () => uni.showToast({ title: '请在小程序设置中允许保存到相册', icon: 'none' }) })
  // #endif
}
</script>

<template>
  <view class="timeline-export">
    <button class="note-toolbar-action" aria-label="导出整页长截图" :aria-busy="busy" :aria-disabled="disabled || busy" :disabled="disabled || busy" @tap="exportImage">
      <NoteIcon id="export-icon" class="wxml2canvas-item" data-component="true" name="download" :size="20" />
    </button>
    <NoteActionSheet v-model:show="permissionOpen" title="允许保存到相册" description="请在设置中允许保存到相册，然后重新点击导出。" :items="[{ value: 'settings', label: '打开设置', icon: 'settings' }]" @select="openAlbumSettings" />
  </view>
</template>

<style scoped>
.timeline-export { flex: 0 0 44px; width: 44px; height: 44px; }
</style>
