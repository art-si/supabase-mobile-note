<script setup lang="ts">
import type { RecordTemplate } from './recordTemplates'

defineProps<{ name: RecordTemplate['icon'] }>()
</script>

<template>
  <view class="record-icon" :class="`record-icon--${name}`" aria-hidden="true" />
</template>

<style scoped>
.record-icon {
  flex: none;
  width: 20px;
  height: 20px;
  background-color: currentColor;
  -webkit-mask: var(--record-icon) center / contain no-repeat;
  mask: var(--record-icon) center / contain no-repeat;
}

.record-icon--bottle { --record-icon: url('./record-icons/bottle.svg'); }
.record-icon--bowl { --record-icon: url('./record-icons/bowl.svg'); }
.record-icon--diaper { --record-icon: url('./record-icons/diaper.svg'); }
.record-icon--moon { --record-icon: url('./record-icons/moon.svg'); }
.record-icon--pill { --record-icon: url('./record-icons/pill.svg'); }
</style>
