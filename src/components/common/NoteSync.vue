<script setup lang="ts">
import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { computed } from 'vue'
import NoteSheet from './NoteSheet.vue'
import { syncState, syncNotes, pendingNotes, keepConflictAsCopy, discardPending } from '@/api/notes'
import { useAuthStore } from '@/stores/auth'
import { getUserFacingErrorMessage } from '@/api/supabase'
defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()
const auth = useAuthStore()
const entries = computed(() => { syncState.revision; return auth.user ? pendingNotes(auth.user.id) : [] })
async function retry() {
  try {
    if (!await auth.ensureValidSession(false)) throw new UserFacingError('请重新登录后同步')
    await auth.requireCloudAccess()
    await syncNotes(auth.token)
  } catch (error) { syncState.error = getUserFacingErrorMessage(error, '同步未完成，请稍后重试') }
}
async function discard(revision: string) {
  try { await discardPending(revision, auth.token); await retry() }
  catch { syncState.error = '无法读取云端版本，请联网后重试' }
}
</script>
<template>
  <NoteSheet :show="show" title="同步状态" @update:show="emit('update:show', $event)">
    <view class="sync">
      <text class="sync__title">{{ !syncState.online ? '当前离线，记录已保存在这台设备' : syncState.busy ? '正在同步你的记录…' : entries.length ? entries.length + ' 条记录等待同步' : '记录已同步' }}</text>
      <text class="sync__hint">联网后自动上传。其他设备的修改会提示处理，保留本机版本时会另存一条记录。</text>
      <text v-if="syncState.error" class="sync__error" role="alert">{{ syncState.error }}</text>
      <view v-for="entry in entries" :key="entry.revision" class="sync__entry">
        <text>{{ entry.kind === 'delete' ? '等待删除' : '等待保存' }}</text>
        <text>{{ entry.note.contentText || '图片笔记' }}</text>
        <button v-if="entry.conflict && entry.kind === 'save'" class="note-btn note-btn--secondary" :disabled="syncState.busy" @tap="keepConflictAsCopy(entry.revision); retry()">保留为新记录</button>
        <button v-if="entry.conflict" class="note-btn note-btn--secondary" :disabled="syncState.busy" @tap="discard(entry.revision)">采用云端版本</button>
      </view>
      <button class="note-btn note-btn--primary" :disabled="!syncState.online || syncState.busy" @tap="retry">立即同步</button>
    </view>
  </NoteSheet>
</template>
<style scoped>
.sync { display: grid; gap: var(--note-space-lg); padding-block: var(--note-space-sm) var(--note-space-xl); }
.sync__title { font-size: var(--note-font-body); font-weight: 600; color: var(--note-text); }
.sync__hint,.sync__error { color: var(--note-text-2); font-size: var(--note-font-footnote); line-height: 1.5; }
.sync__error { color: var(--note-danger); }
.sync__entry { display: grid; gap: 8px; padding: 16px; background: var(--note-fill-2); border-radius: var(--note-radius-lg); color: var(--note-text); font-size: var(--note-font-body); line-height: 1.5; overflow-wrap: anywhere; }
</style>
