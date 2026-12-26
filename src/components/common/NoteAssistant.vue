<script setup lang="ts">
import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { computed, ref, watch } from 'vue'
import { getUserFacingErrorMessage } from '@/api/supabase'
import type { AssistantEntry, AssistantSource, AssistantSummary, AssistantSearch } from '@/api/noteAssistant'
import { useNoteAssistant } from '@/composables/useNoteAssistant'
import { dayKey, formatDateTime, formatDayKey, formatTime, parseDayKey } from '@/utils/format'
import NoteSheet from './NoteSheet.vue'
import NoteIcon from './NoteIcon.vue'

const props = withDefaults(defineProps<{
  show: boolean
  action: 'split' | 'summary' | 'search'
  day: string
  seed?: string
  defaultTime?: string
  saving?: boolean
  saveError?: string
}>(), { seed: '', defaultTime: '', saving: false, saveError: '' })
const emit = defineEmits<{
  'update:show': [boolean]
  save: [AssistantEntry[]]
  source: [string]
}>()
const { run } = useNoteAssistant()
const input = ref('')
const entries = ref<AssistantEntry[] | null>(null)
const summary = ref<AssistantSummary | null>(null)
const search = ref<AssistantSearch | null>(null)
const busy = ref(false)
const error = ref('')
type DateField = 'date' | 'time'
const dateEdit = ref<{ entry: AssistantEntry; index: number; field: DateField } | null>(null)
const dateDraft = ref<string | number>('00:00')
const minDate = new Date(1900, 0, 1).getTime()
const maxDate = new Date(2100, 11, 31).getTime()
const pickerUnits: Record<string, string> = { year: '年', month: '月', date: '日', hour: '时', minute: '分' }
let sequence = 0
const title = computed(() => {
  if (dateEdit.value) return dateEdit.value.field === 'date' ? '选择日期' : '选择时间'
  return { split: 'AI 整理', summary: '当天小结', search: '智能搜索' }[props.action]
})
const dateDraftLabel = computed(() => typeof dateDraft.value === 'number'
  ? formatDayKey(dayKey(new Date(dateDraft.value).toISOString()))
  : dateDraft.value)
const ready = computed(() => props.action === 'summary' || Boolean(input.value.trim()))
const saveable = computed(() => entries.value?.length && entries.value.every(entry => entry.text.trim()))

watch(() => [props.show, props.action, props.day], () => {
  sequence++
  input.value = props.seed
  entries.value = null
  summary.value = null
  search.value = null
  error.value = ''
  busy.value = false
  dateEdit.value = null
}, { immediate: true })

async function generate() {
  if (!ready.value || busy.value || props.saving) return
  const current = ++sequence
  busy.value = true
  error.value = ''
  try {
    if (props.action === 'split') {
      const data = await run({ action: 'split', day: props.day, text: input.value }) as { entries?: AssistantEntry[] }
      if (current === sequence) {
        if (!Array.isArray(data?.entries) || !data.entries.length) throw new UserFacingError('没有可整理的内容')
        entries.value = data.entries
      }
    } else if (props.action === 'summary') {
      const data = await run({ action: 'summary', day: props.day }) as AssistantSummary
      if (current === sequence) {
        if (!Array.isArray(data?.highlights)) throw new UserFacingError('未能生成小结，请重试')
        summary.value = data
      }
    } else {
      const data = await run({ action: 'search', text: input.value }) as AssistantSearch
      if (current === sequence) {
        if (!Array.isArray(data?.rows)) throw new UserFacingError('搜索未完成，请重试')
        search.value = data
      }
    }
  } catch (cause) {
    if (current === sequence) error.value = getUserFacingErrorMessage(cause, '暂时无法完成，请重试')
  } finally {
    if (current === sequence) busy.value = false
  }
}

function close(show: boolean) {
  if (props.saving) return
  if (!show && dateEdit.value) {
    dateEdit.value = null
    return
  }
  emit('update:show', show)
}

function editEntryField(entry: AssistantEntry, index: number, field: DateField) {
  dateDraft.value = field === 'date' ? parseDayKey(entry.day).getTime() : entry.time || props.defaultTime || '00:00'
  dateEdit.value = { entry, index, field }
}

function confirmEntryField() {
  const edit = dateEdit.value
  if (!edit) return
  const value = dateDraft.value
  if (edit.field === 'date' && typeof value === 'number') edit.entry.day = dayKey(new Date(value).toISOString())
  if (edit.field === 'time' && typeof value === 'string') edit.entry.time = value
  dateEdit.value = null
}

function formatPickerItem(part: string, value: string | number) {
  return `${value}${pickerUnits[part] ?? ''}`
}

function sourceLabel(row: AssistantSource) {
  return (props.action === 'summary' ? formatTime(row.createdAt) : formatDateTime(row.createdAt))
    + ' · ' + (row.contentText?.trim() || '查看原记录')
}
</script>

<template>
  <NoteSheet :show="show" :title="title" @update:show="close">
    <template #title-icon>
      <view v-if="dateEdit" class="note-ai__date-icon">
        <NoteIcon :name="dateEdit.field === 'date' ? 'calendar' : 'time'" :size="18" />
      </view>
    </template>

    <view v-if="dateEdit" class="note-ai__date-editor">
      <view class="note-ai__date-heading">
        <text class="note-ai__muted">第 {{ dateEdit.index + 1 }} 条笔记</text>
        <text class="note-ai__date-value" aria-live="polite">{{ dateDraftLabel }}</text>
      </view>
      <wd-datetime-picker-view v-model="dateDraft" :type="dateEdit.field" :min-date="minDate" :max-date="maxDate"
        :visible-item-count="5" :formatter="formatPickerItem" />
    </view>
    <view v-show="!dateEdit" class="note-ai" :aria-busy="busy || saving">
      <text v-if="entries?.length || summary?.highlights.length" class="note-ai__label" role="status">AI 生成</text>
      <template v-if="entries">
        <text class="note-ai__muted">请核对文字和时间，再保存为独立笔记。</text>
        <view v-for="(entry, index) in entries" :key="entry.id" class="note-ai__entry">
          <view class="note-ai__tools">
            <button class="note-ai__link note-ai__date-field" role="button" :tabindex="saving ? -1 : 0"
              :disabled="saving" :aria-label="`修改第 ${index + 1} 条的日期，${formatDayKey(entry.day)}`"
              @tap="editEntryField(entry, index, 'date')" @keydown.enter.prevent="editEntryField(entry, index, 'date')"
              @keydown.space.prevent="editEntryField(entry, index, 'date')">
              <NoteIcon name="calendar" :size="14" />
              <text>{{ formatDayKey(entry.day) }}</text>
            </button>
            <button class="note-ai__link note-ai__date-field" role="button" :tabindex="saving ? -1 : 0"
              :disabled="saving" :aria-label="`修改第 ${index + 1} 条的时间，${entry.time || defaultTime}`"
              @tap="editEntryField(entry, index, 'time')" @keydown.enter.prevent="editEntryField(entry, index, 'time')"
              @keydown.space.prevent="editEntryField(entry, index, 'time')">
              <NoteIcon name="time" :size="14" />
              <text>{{ entry.time || defaultTime }}</text>
            </button>
            <button v-if="entries.length > 1" class="note-ai__link note-ai__remove" :disabled="saving" :aria-label="`移除第 ${index + 1} 条`" @tap="entries.splice(index, 1)">
              <NoteIcon name="close" size="30rpx" />
            </button>
          </view>
          <textarea v-model="entry.text" class="note-ai__input" auto-height :disabled="saving" :maxlength="1000" :aria-label="`第 ${index + 1} 条笔记`" />
        </view>
      </template>
      <template v-else-if="summary">
        <text class="note-ai__muted">{{ formatDayKey(day) }} · {{ summary.truncated ? '最近 ' : '' }}{{ summary.count }} 条记录</text>
        <text v-if="!summary.highlights.length" class="note-ai__empty">{{ summary.count ? '这一天没有可整理的文字内容。' : '这一天还没有云端记录。' }}</text>
        <view v-for="(item, index) in summary.highlights" :key="index" class="note-ai__entry">
          <text class="note-ai__highlight">{{ item.text }}</text>
          <button v-for="row in item.sources" :key="row.id" class="note-ai__source" @tap="emit('source', row.id)"><text class="note-ai__source-label">{{ sourceLabel(row) }}</text></button>
        </view>
      </template>
      <template v-else>
        <template v-if="action === 'summary'">
          <text class="note-ai__muted">{{ formatDayKey(day) }} · 仅将当天的云端文字和标签交给 AI 整理，不发送图片。</text>
        </template>
        <template v-else>
          <text class="note-ai__label">{{ action === 'split' ? '要整理的文字' : '你想找什么？' }}</text>
          <textarea v-model="input" class="note-ai__input note-ai__input--query" auto-height
            :disabled="busy" :maxlength="action === 'split' ? 5000 : 160"
            :aria-label="action === 'split' ? '要整理的文字' : '搜索问题'"
            :placeholder="action === 'split' ? '例如：7点喝奶，9点吃辅食…' : '例如：上周哪天吃了山药粥…'"
            @input="search = null" />
          <text class="note-ai__muted">{{ action === 'split' ? '仅发送这段文字给 AI，确认后才会保存。' : 'AI 只解析问题；匹配的笔记直接从云端查找。' }}</text>
        </template>
        <template v-if="search">
          <text v-if="!search.rows.length" class="note-ai__empty">没有匹配记录，试试缩短关键词或换个日期。</text>
          <text v-if="search.truncated" class="note-ai__muted">显示最新 30 条，缩小日期范围可找到更早的记录。</text>
          <button v-for="row in search.rows" :key="row.id" class="note-ai__source" @tap="emit('source', row.id)"><text class="note-ai__source-label">{{ sourceLabel(row) }}</text></button>
        </template>
      </template>
      <text v-if="busy" class="note-ai__muted" role="status">{{ action === 'search' ? '正在搜索…' : '正在整理…' }}</text>
      <text v-if="error || saveError" class="note-ai__error" role="alert">{{ error || saveError }}</text>
    </view>
    <template #footer>
      <view v-if="dateEdit" class="note-ai__footer">
        <button class="note-btn note-btn--secondary" role="button" tabindex="0" @tap="dateEdit = null"
          @keydown.enter.prevent="dateEdit = null" @keydown.space.prevent="dateEdit = null">取消</button>
        <button class="note-btn note-btn--primary" role="button" tabindex="0" @tap="confirmEntryField"
          @keydown.enter.prevent="confirmEntryField" @keydown.space.prevent="confirmEntryField">完成</button>
      </view>
      <view v-else-if="entries" class="note-ai__footer">
        <button class="note-btn note-btn--plain" :disabled="saving" @tap="entries = null">返回修改</button>
        <button class="note-btn note-btn--primary" :disabled="!saveable || saving" @tap="emit('save', entries)">{{ saving ? '保存中…' : `保存 ${entries.length} 条` }}</button>
      </view>
      <button v-else-if="!summary" class="note-btn note-btn--primary note-ai__submit" :disabled="busy || !ready" @tap="generate">
        {{ busy ? '请稍候…' : action === 'summary' ? '生成小结' : action === 'split' ? '整理文字' : '搜索' }}
      </button>
      <button v-else class="note-btn note-btn--primary note-ai__submit" @tap="close(false)">完成</button>
    </template>
  </NoteSheet>
</template>

<style scoped lang="scss">
.note-ai { display: grid; gap: var(--note-space-md); padding-block: var(--note-space-sm) var(--note-space-xl); }
.note-ai__label, .note-ai__highlight { color: var(--note-text); font-size: var(--note-font-subhead); font-weight: 600; line-height: 1.5; }
.note-ai__muted, .note-ai__error, .note-ai__empty { color: var(--note-text-2); font-size: var(--note-font-footnote); line-height: 1.5; overflow-wrap: anywhere; }
.note-ai__error { color: var(--note-danger); }
.note-ai__entry { display: grid; gap: 8px; min-width: 0; padding: 12px; border: 1px solid var(--note-separator); border-radius: var(--note-radius-lg); }
.note-ai__tools, .note-ai__footer { display: flex; gap: 8px; align-items: center; }
.note-ai__tools { flex-wrap: wrap; }
.note-ai__footer .note-btn--primary { flex: 1; }
.note-ai__submit { width: 100%; }
.note-ai__link, .note-ai__source { display: flex; align-items: center; min-height: 44px; padding: 8px; margin: 0; border: 0; background: transparent; color: var(--note-accent-text); font-size: var(--note-font-footnote); line-height: 1.45; }
.note-ai__link::after, .note-ai__source::after { border: 0; }
.note-ai__link:active, .note-ai__source:active { background: var(--note-fill); }
.note-ai__date-field {
  flex: none;
  gap: var(--note-space-xs);
  padding: 0 var(--note-space-sm);
  border-radius: var(--note-radius-sm);
  background: var(--note-fill-2);
  font-size: var(--note-font-subhead);
  font-variant-numeric: tabular-nums;
}
.note-ai__date-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: var(--note-radius-sm);
  background: var(--note-accent-soft);
  color: var(--note-accent-text);
}
.note-ai__date-editor {
  --wot-picker-view-column-item-height: 44px;
  --wot-picker-view-bg: var(--note-surface);
  --wot-picker-view-padding: 0;
  --wot-picker-view-roller-bg: var(--note-accent-soft);
  --wot-picker-view-roller-border-radius: var(--note-radius-md);
  --wot-picker-view-mask-start-color: var(--note-surface);
  --wot-picker-view-mask-end-color: transparent;
  --wot-picker-view-column-item-font-size: var(--note-font-body);
  --wot-picker-view-column-item-color: var(--note-text);
  --wot-picker-view-column-item-padding: 0 var(--note-space-xs);
  padding-block: var(--note-space-md) var(--note-space-lg);
  font-variant-numeric: tabular-nums;
}
/* #ifdef H5 */
.note-ai__date-editor :deep(.uni-picker-view-content) {
  // Uni measures the scroll extent before its own padding is initialized.
  padding-block: calc(2 * var(--wot-picker-view-column-item-height)) !important;
}
.note-ai__date-editor :deep(.wd-picker-view__column-item) {
  height: var(--wot-picker-view-column-item-height);
}
/* #endif */
.note-ai__date-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--note-space-sm);
  margin-bottom: var(--note-space-md);
  padding: var(--note-space-md) var(--note-space-lg);
  border-radius: var(--note-radius-md);
  background: var(--note-fill-2);
}
.note-ai__date-value {
  color: var(--note-text);
  font-size: var(--note-font-body);
  font-weight: 600;
}
.note-ai__remove { margin-left: auto; min-width: 44px; }
.note-ai__source { width: 100%; text-align: left; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border-radius: var(--note-radius-sm); background: var(--note-fill-2); }
.note-ai__source-label { display: block; line-height: 1.6; padding: 2px 0; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.note-ai__input { width: 100%; box-sizing: border-box; min-height: 48px; padding: var(--note-space-md); border-radius: var(--note-radius-md); background: var(--note-fill-2); color: var(--note-text); font-size: var(--note-font-input); line-height: 1.5; }
.note-ai__input--query { min-height: 72px; }
</style>
