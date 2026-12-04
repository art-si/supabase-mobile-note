<script setup lang="ts">
import NoteIcon from './NoteIcon.vue'
import NoteSheet from './NoteSheet.vue'
import type { NoteIconName } from './icon-glyphs'

withDefaults(defineProps<{
  show: boolean
  title: string
  description?: string
  cancelText?: string
  items: Array<{ value: string; label: string; icon: NoteIconName; danger?: boolean }>
}>(), { description: '', cancelText: '取消' })

const emit = defineEmits<{
  'update:show': [value: boolean]
  select: [value: string]
}>()

function select(value: string) {
  emit('update:show', false)
  emit('select', value)
}
</script>

<template>
  <NoteSheet :show="show" :title="title" @update:show="emit('update:show', $event)">
    <view class="note-action-sheet">
      <text v-if="description" class="note-action-sheet__description">{{ description }}</text>
      <view class="note-action-sheet__items">
        <button
          v-for="item in items"
          :key="item.value"
          class="note-action-sheet__row"
          :class="{ 'note-action-sheet__row--danger': item.danger }"
          role="button"
          tabindex="0"
          @tap="select(item.value)"
          @keydown.enter.prevent="select(item.value)"
          @keydown.space.prevent="select(item.value)"
        >
          <view class="note-action-sheet__icon"><NoteIcon :name="item.icon" :size="20" /></view>
          <text class="note-action-sheet__label">{{ item.label }}</text>
          <view class="note-action-sheet__chevron">
            <NoteIcon name="chevron-right" :size="14" />
          </view>
        </button>
      </view>
    </view>
    <template #footer>
      <button
        class="note-btn note-btn--secondary note-action-sheet__cancel"
        role="button"
        tabindex="0"
        @tap="emit('update:show', false)"
        @keydown.enter.prevent="emit('update:show', false)"
        @keydown.space.prevent="emit('update:show', false)"
      >
        {{ cancelText }}
      </button>
    </template>
  </NoteSheet>
</template>

<style scoped lang="scss">
.note-action-sheet {
  display: grid;
  gap: var(--note-space-md);
  padding-bottom: var(--note-space-md);
}

.note-action-sheet__items {
  overflow: hidden;
  border-radius: var(--note-radius-lg);
  background: var(--note-surface-2);
}

.note-action-sheet__description {
  color: var(--note-text-2);
  font-size: var(--note-font-footnote);
  line-height: 1.5;
}

.note-action-sheet__row {
  display: grid;
  box-sizing: border-box;
  grid-template-columns: 28px minmax(0, 1fr) 16px;
  align-items: center;
  gap: var(--note-space-sm);
  width: 100%;
  min-height: 56px;
  margin: 0;
  padding: var(--note-space-sm) var(--note-space-md);
  border: 0;
  border-radius: 0;
  color: var(--note-text);
  background: transparent;
  text-align: left;
  line-height: 1.4;
  transition: background-color var(--note-duration-fast) var(--note-ease);
}

.note-action-sheet__row::after,
.note-action-sheet__cancel::after {
  border: 0;
}

.note-action-sheet__row + .note-action-sheet__row {
  border-top: 1px solid var(--note-separator);
}

.note-action-sheet__row:focus-visible {
  outline-offset: -3px;
}

.note-action-sheet__row:active,
.note-action-sheet__row.button-hover {
  background: var(--note-fill);
}

.note-action-sheet__chevron {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 36px;
  color: var(--note-text-3);
}

.note-action-sheet__icon {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--note-accent-text);
}

.note-action-sheet__label {
  flex: 1;
  min-width: 0;
  font-size: var(--note-font-subhead);
  font-weight: 600;
  line-height: 1.3;
}

.note-action-sheet__row--danger {
  color: var(--note-danger);
  background: var(--note-danger-soft);
}

.note-action-sheet__row--danger .note-action-sheet__icon,
.note-action-sheet__row--danger .note-action-sheet__chevron {
  color: var(--note-danger);
}

.note-action-sheet__cancel {
  width: 100%;
}
</style>
