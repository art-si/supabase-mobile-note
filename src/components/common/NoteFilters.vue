<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import NoteCalendar from './NoteCalendar.vue'
import NoteIcon from './NoteIcon.vue'
import NoteSheet from './NoteSheet.vue'
import { useNotesStore } from '@/stores/notes'
const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [value: boolean] }>()
const store = useNotesStore()
const calendarOpen = ref(false)
const dateField = ref<'from' | 'to'>('from')
function chooseDate(field: 'from' | 'to') { dateField.value = field; calendarOpen.value = true }
function selectDate(day: string) { if (dateField.value === 'from') from.value = day; else to.value = day }
const tag = ref(''), from = ref(''), to = ref(''), error = ref('')
watch(() => props.show, open => { if (open) { tag.value = store.filter.tag; from.value = store.filter.from; to.value = store.filter.to } })
const tags = computed(() => {
  const values = new Set<string>()
  for (const note of [...store.notes, ...store.dayNotes]) {
    for (const item of note.tags) values.add(item)
  }
  return [...values].sort()
})
async function apply(reset = false) {
  error.value = ''
  if (!reset && from.value && to.value && from.value > to.value) { error.value = '结束日期应晚于或等于开始日期'; return }
  const previous = { ...store.filter }
  store.filter = reset ? { tag: '', from: '', to: '' } : { tag: tag.value.trim(), from: from.value, to: to.value }
  try {
    await store.search(store.keyword, true)
    await store.selectDay('')
    emit('update:show', false)
  } catch (cause) {
    console.warn('[note-filters] request failed', cause)
    store.filter = previous
    error.value = '筛选未完成，请重试'
  }
}
</script>
<template>
  <NoteSheet :show="show" title="筛选记录" @update:show="emit('update:show', $event)">
    <view class="filters">
      <text class="filters__label">日期范围</text>
      <view class="filters__dates">
        <button aria-label="选择开始日期" @tap="chooseDate('from')"><NoteIcon name="calendar" size="28rpx" /><text>{{ from || '开始日期' }}</text></button>
        <text>—</text>
        <button aria-label="选择结束日期" @tap="chooseDate('to')"><NoteIcon name="calendar" size="28rpx" /><text>{{ to || '结束日期' }}</text></button>
      </view>
      <text class="filters__label">标签</text>
      <input v-model="tag" class="filters__input" maxlength="30" aria-label="筛选标签" placeholder="填写或选择标签" />
      <view class="filters__tags">
        <button v-for="item in tags" :key="item" :aria-pressed="tag === item" @tap="tag = tag === item ? '' : item"># {{ item }}</button>
      </view>
      <text v-if="error" role="alert">{{ error }}</text>
      <view class="filters__actions">
        <button class="note-btn note-btn--secondary" @tap="tag = ''; from = ''; to = ''; apply(true)">重置</button>
        <button class="note-btn note-btn--primary" :disabled="store.loading" @tap="apply()">{{ store.loading ? '筛选中…' : '查看记录' }}</button>
      </view>
    </view>
  </NoteSheet>
  <NoteCalendar v-model:show="calendarOpen" :selected-day="dateField === 'from' ? from : to" :title="dateField === 'from' ? '开始日期' : '结束日期'" :show-counts="false" @select="selectDate" />
</template>
<style scoped>
.filters { display: grid; gap: var(--note-space-lg); padding-block: var(--note-space-sm) var(--note-space-xl); color: var(--note-text); }
.filters__label { font-size: var(--note-font-footnote); color: var(--note-text-2); }
.filters__dates { display: flex; gap: 12px; align-items: center; }
.filters__dates button { flex: 1; min-width: 0; gap: 8px; margin: 0; padding: 0 8px; border: 0; color: var(--note-text); line-height: 1.4; display: flex; justify-content: center; align-items: center; min-height: 48px; border-radius: var(--note-radius-md); background: var(--note-fill-2); font-size: var(--note-font-body); }
.filters__dates button::after { border: 0; }
.filters__input { min-height: 48px; background: var(--note-fill-2); border-radius: var(--note-radius-md); padding: 0 12px; font-size: var(--note-font-input); }
.filters__tags { display: flex; flex-wrap: wrap; gap: 8px; }
.filters__tags button { margin: 0; padding: 0 12px; min-height: 44px; display: flex; align-items: center; max-width: 100%; border: 0; border-radius: var(--note-radius-md); color: var(--note-text-2); background: var(--note-fill-2); white-space: normal; overflow-wrap: anywhere; font-size: var(--note-font-footnote); line-height: 1.4; }
.filters__tags button::after { border: 0; }
.filters__tags button[aria-pressed="true"] { background: var(--note-accent-soft); color: var(--note-accent-text); }
.filters__actions { display: flex; gap: 12px; }
.filters__actions button { flex: 1; }
</style>
