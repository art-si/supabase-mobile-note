<script setup lang="ts">
import { ref, computed } from 'vue'
import NoteSheet from './NoteSheet.vue'
const props = defineProps<{ show: boolean; kind: string }>()
const emit = defineEmits<{ 'update:show': [value: boolean]; insert: [text: string, tag: string] }>()
const quantity = ref(''), remark = ref('')
const unit = computed(() => props.kind === '喂奶' ? '毫升' : props.kind === '睡眠' ? '分钟' : '')
function insert() {
  const parts = [props.kind + '：', quantity.value.trim() + (quantity.value.trim() ? unit.value : ''), remark.value.trim()].filter(Boolean)
  if (parts.length === 1) return
  emit('insert', parts.join(' '), props.kind)
  emit('update:show', false)
  quantity.value = ''; remark.value = ''
}
</script>
<template>
  <NoteSheet :show="show" :title="kind + '记录'" @update:show="emit('update:show', $event)">
    <view class="template">
      <text class="template__hint">填好后插入正文，可继续补充文字和图片。</text>
      <view v-if="unit" class="template__field">
        <text>{{ kind === '睡眠' ? '睡眠时长' : '奶量' }}</text>
        <input v-model="quantity" type="digit" maxlength="8" :aria-label="kind === '睡眠' ? '睡眠分钟数' : '奶量毫升数'" placeholder="填写数量" />
        <text>{{ unit }}</text>
      </view>
      <view class="template__field template__field--stack">
        <text>{{ kind === '用药' ? '药名、剂量与备注' : kind === '排便' ? '性状与备注' : kind === '辅食' ? '食物与食量' : '备注' }}</text>
        <textarea v-model="remark" maxlength="300" auto-height :aria-label="kind + '备注'" placeholder="补充这次记录…" />
      </view>
      <button class="note-btn note-btn--primary" :disabled="!quantity.trim() && !remark.trim()" @tap="insert">插入记录</button>
    </view>
  </NoteSheet>
</template>
<style scoped>
.template { display: grid; gap: 16px; padding: 8px 20px 24px; }
.template__hint { color: var(--note-text-2); font-size: var(--note-font-footnote); line-height: 1.5; }
.template__field { display: flex; gap: 12px; align-items: center; padding: 16px; border-radius: 14px; background: var(--note-fill-2); color: var(--note-text); font-size: var(--note-font-body); }
.template__field input { flex: 1; min-width: 0; min-height: 44px; text-align: right; font-size: var(--note-font-body); }
.template__field--stack { align-items: stretch; flex-direction: column; }
.template__field textarea { width: 100%; min-height: 72px; font-size: var(--note-font-body); }
</style>
