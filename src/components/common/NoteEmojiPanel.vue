<script setup lang="ts">
import { computed, ref } from 'vue'
import NoteIcon from './NoteIcon.vue'
import { EMOJI_CATEGORIES, loadRecentEmojis, pushRecentEmoji } from '@/utils/emoji'

const emit = defineEmits<{
  pick: [emoji: string]
  close: []
}>()

const recent = ref<string[]>(loadRecentEmojis())
const active = ref(recent.value.length ? 'recent' : EMOJI_CATEGORIES[0]!.id)

const visibleEmojis = computed(() => {
  if (active.value === 'recent') return recent.value
  return EMOJI_CATEGORIES.find((category) => category.id === active.value)?.emojis ?? []
})

function onPick(emoji: string) {
  recent.value = pushRecentEmoji(emoji)
  emit('pick', emoji)
}
</script>

<template>
  <view class="emoji-panel">
    <view class="emoji-panel__head">
      <scroll-view scroll-x class="emoji-panel__tabs" :show-scrollbar="false">
        <view class="emoji-panel__tabs-row">
          <button
            v-if="recent.length"
            class="emoji-tab"
            :class="{ 'emoji-tab--active': active === 'recent' }"
            :aria-pressed="active === 'recent'"
            @mousedown.prevent
            @tap="active = 'recent'"
          >
            最近
          </button>
          <button
            v-for="category in EMOJI_CATEGORIES"
            :key="category.id"
            class="emoji-tab"
            :class="{ 'emoji-tab--active': active === category.id }"
            :aria-pressed="active === category.id"
            @mousedown.prevent
            @tap="active = category.id"
          >
            {{ category.name }}
          </button>
        </view>
      </scroll-view>
      <button
        class="emoji-panel__close"
        role="button"
        tabindex="0"
        aria-label="收起表情面板"
        @mousedown.prevent
        @tap="emit('close')"
        @keydown.enter.prevent="emit('close')"
        @keydown.space.prevent="emit('close')"
      >
        <NoteIcon name="close" size="32rpx" />
      </button>
    </view>
    <scroll-view scroll-y class="emoji-panel__body">
      <view class="emoji-panel__grid">
        <button
          v-for="emoji in visibleEmojis"
          :key="emoji"
          class="emoji-cell"
          :aria-label="`插入表情 ${emoji}`"
          @mousedown.prevent
          @tap="onPick(emoji)"
        >
          <text class="emoji-cell__glyph">{{ emoji }}</text>
        </button>
      </view>
    </scroll-view>
  </view>
</template>

<style scoped lang="scss">
.emoji-panel {
  display: flex;
  flex-direction: column;
  height: var(--emoji-height);
  overflow: hidden;
  overscroll-behavior: contain;
  border-radius: var(--note-radius-xl) var(--note-radius-xl) 0 0;
  background: var(--note-surface);
  box-shadow: var(--note-shadow-floating);
}

.emoji-panel__head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8rpx;
  padding: var(--note-space-sm) var(--note-content-inset);
  border-bottom: 1rpx solid var(--note-separator);
}

.emoji-panel__tabs {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
}

.emoji-panel__tabs-row {
  display: inline-flex;
  gap: 8rpx;
}

.emoji-tab {
  position: relative;
  z-index: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 68rpx;
  min-height: 44px;
  margin: 0;
  padding: 0 20rpx;
  border: 0;
  border-radius: 999rpx;
  background: transparent;
  color: var(--note-text-2);
  font-size: var(--note-font-footnote);
  font-weight: 600;
  line-height: 1.2;
}

.emoji-tab--active {
  color: var(--note-accent-text);
}

.emoji-tab--active::before {
  position: absolute;
  z-index: -1;
  inset: 5px 0;
  border-radius: inherit;
  background: var(--note-accent-soft);
  content: '';
}

.emoji-panel__close {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: var(--note-text-2);
  background: var(--note-fill);
}

.emoji-panel__body {
  flex: 1 1 0;
  height: 100%;
  min-height: 0;
  overscroll-behavior: contain;
}

.emoji-panel__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
  padding: var(--note-space-sm) var(--note-content-inset);
}

.emoji-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  height: clamp(44px, 92rpx, 52px);
  min-height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--note-radius-sm);
  background: transparent;
  transition: background-color var(--note-duration-fast) var(--note-ease);
}

.emoji-cell:active {
  background: var(--note-fill);
}

.emoji-cell__glyph {
  font-size: 48rpx;
  line-height: 1;
}

.emoji-tab::after,
.emoji-panel__close::after,
.emoji-cell::after {
  border: 0;
}
</style>
