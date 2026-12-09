<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import NoteRecordIcon from './NoteRecordIcon.vue'
import NoteSheet from './NoteSheet.vue'
import type { RecordTemplate } from './recordTemplates'

const props = defineProps<{ show: boolean; template: RecordTemplate }>()
const emit = defineEmits<{ 'update:show': [value: boolean]; insert: [text: string, tag: RecordTemplate['kind']] }>()
const quantity = ref('')
const remark = ref('')
const amount = computed(() => {
  const value = quantity.value.trim()
  return props.template.quantity && value ? value + props.template.quantity.unit : ''
})
const canInsert = computed(() => Boolean(amount.value || remark.value.trim()))

function clearFields() {
  quantity.value = ''
  remark.value = ''
}

watch(() => props.template.kind, clearFields)

function insert() {
  if (!canInsert.value) return
  const kind = props.template.kind
  const parts = [kind + '：', amount.value, remark.value.trim()].filter(Boolean)
  emit('insert', parts.join(' '), kind)
  emit('update:show', false)
  clearFields()
}
</script>

<template>
  <NoteSheet :show="show" :title="template.kind + '记录'" @update:show="emit('update:show', $event)">
    <template #title-icon>
      <view class="record-template__title-icon">
        <NoteRecordIcon :name="template.icon" />
      </view>
    </template>

    <view class="record-template">
      <text class="record-template__hint">填好后插入正文，可继续补充文字和图片。</text>
      <view v-if="template.quantity" class="record-template__field">
        <text>{{ template.quantity.label }}</text>
        <input
          v-model="quantity"
          type="digit"
          maxlength="8"
          :aria-label="`${template.quantity.label}（${template.quantity.unit}）`"
          placeholder="填写数量"
        />
        <text class="record-template__unit">{{ template.quantity.unit }}</text>
      </view>
      <view class="record-template__field record-template__field--notes">
        <text>{{ template.remarkLabel }}</text>
        <textarea v-model="remark" maxlength="300" auto-height :aria-label="template.remarkLabel" placeholder="补充这次记录…" />
      </view>
      <button
        class="note-btn note-btn--primary record-template__insert"
        role="button"
        :tabindex="canInsert ? 0 : -1"
        :aria-disabled="!canInsert"
        :disabled="!canInsert"
        @tap="insert"
        @keydown.enter.prevent="insert"
        @keydown.space.prevent="insert"
      >
        插入记录
      </button>
    </view>
  </NoteSheet>
</template>

<style scoped>
.record-template {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--note-space-md);
  padding-block: var(--note-space-xs) var(--note-space-xl);
}

.record-template__title-icon {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--note-radius-sm);
  background: var(--note-accent-soft);
  color: var(--note-accent-text);
}

.record-template__hint {
  color: var(--note-text-2);
  font-size: var(--note-font-footnote);
  line-height: 1.5;
}

.record-template__field {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  border-radius: var(--note-radius-lg);
  background: var(--note-fill-2);
  color: var(--note-text);
  font-size: var(--note-font-body);
}

.record-template__field input {
  flex: 1 1 0;
  min-width: 0;
  min-height: 44px;
  font-size: var(--note-font-input);
  text-align: right;
}

.record-template__unit {
  color: var(--note-text-2);
}

.record-template__field--notes {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding-block: 12px;
}

.record-template__field textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 64px;
  font-size: var(--note-font-input);
}

.record-template__insert {
  margin-top: var(--note-space-xs);
}
</style>
