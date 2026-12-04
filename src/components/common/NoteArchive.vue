<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import NoteIcon from './NoteIcon.vue'
import NoteActionSheet from './NoteActionSheet.vue'
import NoteSheet from './NoteSheet.vue'
import { noteArchive, restoreArchived, forgetArchive, purgeArchive } from '@/api/notes'
import { restoreLocalNote } from '@/api/localNotes'
import { useAuthStore } from '@/stores/auth'
import { useStorageModeStore } from '@/stores/storageMode'
import { useNotesStore } from '@/stores/notes'
import { formatTime, formatDayKey, dayKey } from '@/utils/format'
import { getUserFacingErrorMessage } from '@/api/supabase'
defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()
const auth = useAuthStore(), storage = useStorageModeStore(), store = useNotesStore()
const selecting = ref(false)
const selected = ref<string[]>([])
const deleteIds = ref<string[]>([])
const deleteOpen = ref(false)
function toggle(at: string) { if (busy.value) return; selected.value = selected.value.includes(at) ? selected.value.filter(id => id !== at) : [...selected.value, at] }
function confirmDelete(ids: string[]) { deleteIds.value = ids; deleteOpen.value = true }
async function permanentlyDelete() {
  if (busy.value) return
  busy.value = 'purge'; error.value = ''
  try {
    await purgeArchive(deleteIds.value, auth.token, owner.value)
    selected.value = []; selecting.value = false
    uni.showToast({ title: '已彻底删除', icon: 'none' })
  } catch (cause) { error.value = getUserFacingErrorMessage(cause) }
  finally { busy.value = '' }
}
const tab = ref<'deleted' | 'revision'>('deleted')
watch(tab, () => { selected.value = []; selecting.value = false })
const busy = ref(''), error = ref('')
const owner = computed(() => storage.mode === 'local' ? 'local-device' : auth.user?.id || '')
const entries = computed(() => owner.value ? noteArchive(owner.value).filter(row => row.kind === tab.value) : [])
async function restore(at: string) {
  if (busy.value) return
  busy.value = at; error.value = ''
  try {
    if (storage.mode === 'local') {
      const entry = noteArchive(owner.value).find(row => row.at === at)
      if (!entry) return
      restoreLocalNote(entry.kind === 'revision' ? { ...entry.note, id: 'local-restored-' + Date.now() } : entry.note)
      forgetArchive(at, owner.value)
    } else await restoreArchived(at, auth.token, owner.value)
    await store.refreshActive()
    uni.showToast({ title: tab.value === 'revision' ? '已另存为一条记录' : '已恢复', icon: 'none' })
  } catch (cause) { error.value = getUserFacingErrorMessage(cause) }
  finally { busy.value = '' }
}
</script>
<template>
  <NoteSheet :show="show" title="记录保护" @update:show="emit('update:show', $event)">
    <view class="archive">
      <text class="archive__hint">这台设备保留的删除记录和修改前版本，可随时找回。</text>
      <view class="archive__tabs" role="group" aria-label="记录类型">
        <button :aria-pressed="tab === 'deleted'" @tap="tab = 'deleted'">回收站</button>
        <button :aria-pressed="tab === 'revision'" @tap="tab = 'revision'">编辑历史</button>
      </view>
      <view v-if="entries.length" class="archive__manage">
        <button @tap="selecting = !selecting; selected = []">{{ selecting ? '完成选择' : '批量管理' }}</button>
        <button v-if="selecting" @tap="selected = selected.length === entries.length ? [] : entries.map(item => item.at)">{{ selected.length === entries.length ? '取消全选' : '全选' }}</button>
        <button v-if="selecting" class="archive__danger" :disabled="!selected.length || !!busy" @tap="confirmDelete(selected)">删除 {{ selected.length }} 项</button>
        <button v-else class="archive__danger" :disabled="!!busy" @tap="confirmDelete(entries.map(item => item.at))">清空</button>
      </view>
      <text v-if="error"  role="alert">{{ error }}</text>
      <view v-if="!entries.length" class="archive__empty">这里暂时没有记录</view>
      <view v-for="item in entries" :key="item.at" class="archive__item"
        :class="{ 'archive__item--selecting': selecting, 'archive__item--checked': selecting && selected.includes(item.at) }"
        :role="selecting ? 'checkbox' : undefined"
        :aria-checked="selecting ? selected.includes(item.at) : undefined"
        :aria-label="selecting ? '选择记录 ' + (item.note.contentText || '图片笔记') : undefined"
        :tabindex="selecting ? 0 : undefined"
        @tap="selecting && toggle(item.at)"
        @keydown.enter.prevent="selecting && toggle(item.at)"
        @keydown.space.prevent="selecting && toggle(item.at)">
        <view v-if="selecting" class="archive__checkbox" aria-hidden="true">
          <NoteIcon v-if="selected.includes(item.at)" name="check" size="28rpx" />
        </view>
        <view class="archive__copy">
          <text class="archive__date">{{ formatDayKey(dayKey(item.note.createdAt)) }} · {{ formatTime(item.note.createdAt) }}</text>
          <text class="archive__text">{{ item.note.contentText || '图片笔记' }}</text>
          <text v-if="item.note.images.length" class="archive__date">{{ item.note.images.length }} 张图片</text>
          <view v-if="!selecting" class="archive__actions">
            <button class="archive__danger" :disabled="!!busy" @tap="confirmDelete([item.at])">彻底删除</button>
            <button :disabled="!!busy" @tap="restore(item.at)">{{ busy === item.at ? '正在恢复…' : tab === 'revision' ? '另存此版本' : '恢复记录' }}</button>
          </view>
        </view>
      </view>
    </view>
  </NoteSheet>
  <NoteActionSheet v-model:show="deleteOpen" :title="'彻底删除 ' + deleteIds.length + ' 项记录？'"
    description="这些记录及未被其他记录使用的附件将永久删除，无法恢复。"
    :items="[{ value: 'purge', label: '彻底删除', icon: 'trash', danger: true }]" @select="permanentlyDelete" />
</template>
<style scoped>
.archive { display: grid; gap: var(--note-space-lg); padding-block: var(--note-space-sm) var(--note-space-xl); }
.archive__hint,.archive__date { color: var(--note-text-2); font-size: var(--note-font-footnote); line-height: 1.5; }
.archive__tabs { display: flex; background: var(--note-fill); padding: var(--note-space-xs); border-radius: var(--note-radius-md); }
.archive__tabs button { flex: 1; }
.archive button { display: flex; justify-content: center; align-items: center; min-height: 44px; border: 0; margin: 0; padding: 0 12px; color: var(--note-accent-text); background: transparent; font-size: var(--note-font-footnote); line-height: 1.4; border-radius: var(--note-radius-sm); }
.archive button::after { border: 0; }
.archive__tabs button[aria-pressed="true"] { background: var(--note-surface); box-shadow: var(--note-shadow-sm); }
.archive__item { padding: 16px; display: grid; gap: 12px; border: 1px solid transparent; background: var(--note-fill-2); border-radius: var(--note-radius-lg); }
.archive__text { color: var(--note-text); font-size: var(--note-font-body); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.archive__item button { justify-self: end; background: var(--note-accent-soft); }
.archive__manage,.archive__actions { display: flex; align-items: center; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
.archive .archive__danger { color: var(--note-danger); background: transparent; }
.archive__manage button:first-child { margin-right: auto; }
.archive__copy { display: grid; gap: 8px; min-width: 0; }
.archive__item--selecting { grid-template-columns: 24px minmax(0, 1fr); cursor: pointer; }
.archive__item--checked { border-color: var(--note-accent); background: var(--note-accent-soft); }
.archive__checkbox { display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; box-sizing: border-box; border: 1.5px solid var(--note-text-3); border-radius: 50%; color: var(--note-accent-contrast); }
.archive__item--checked .archive__checkbox { border-color: var(--note-accent); background: var(--note-accent); }
.archive__item--selecting:focus-visible { outline: 2px solid var(--note-accent); outline-offset: 3px; }
.archive__empty { padding: 40px 0; text-align: center; color: var(--note-text-2); font-size: var(--note-font-body); }
</style>
