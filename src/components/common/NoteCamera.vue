<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref } from 'vue'
import NoteSheet from './NoteSheet.vue'
import type { ChosenImage } from '@/api/noteImages'

const emit = defineEmits<{ close: []; select: [file: ChosenImage] }>()
const ready = ref(false)
const message = ref('')
const photo = ref('')
let video: HTMLVideoElement | undefined
let stream: MediaStream | undefined
let generation = 0

function stopCamera() {
  generation++
  ready.value = false
  stream?.getTracks().forEach(track => track.stop())
  stream = undefined
  if (video) {
    video.onloadeddata = null
    video.srcObject = null
    video.remove()
    video = undefined
  }
}

async function startCamera() {
  stopCamera()
  const attempt = generation
  photo.value = ''
  message.value = '正在打开相机…'
  await nextTick()
  const frame = document.getElementById('note-camera-preview')
  if (!frame || generation !== attempt) return
  try {
    const input = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    })
    if (generation !== attempt || document.hidden) {
      input.getTracks().forEach(track => track.stop())
      return
    }
    stream = input
    video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.onloadeddata = () => {
      if (generation === attempt) { ready.value = true; message.value = '' }
    }
    video.srcObject = input
    frame.appendChild(video)
    await video.play()
  } catch (error) {
    if (generation !== attempt) return
    stopCamera()
    message.value = error instanceof DOMException && error.name === 'NotAllowedError'
      ? '请在系统设置中允许使用相机，或取消并从相册选择。'
      : '相机暂时无法使用，请重试或从相册选择。'
  }
}

function takePhoto() {
  if (!ready.value || !video?.videoWidth || !video.videoHeight) return
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight))
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) { message.value = '未能保存这一帧，请重试。'; return }
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  photo.value = canvas.toDataURL('image/jpeg', 0.9)
  stopCamera()
}

function usePhoto() {
  if (!photo.value) return
  const encoded = photo.value.slice(photo.value.indexOf(',') + 1)
  emit('select', { path: photo.value, size: Math.floor(encoded.length * 3 / 4) })
}

function onVisibilityChange() {
  if (document.hidden && stream) {
    stopCamera()
    emit('close')
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
  void startCamera()
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  stopCamera()
})
</script>

<template>
  <NoteSheet :show="true" title="拍照" @update:show="emit('close')">
    <view class="note-camera">
      <view id="note-camera-preview" class="note-camera__preview">
        <image v-if="photo" :src="photo" mode="aspectFit" aria-label="拍摄预览" />
      </view>
      <text v-if="message" class="note-camera__message" aria-live="polite">{{ message }}</text>
    </view>
    <template #footer>
      <view class="note-camera__actions">
        <button class="note-btn note-btn--secondary" @tap="photo ? startCamera() : emit('close')">{{ photo ? '重拍' : '取消' }}</button>
        <button v-if="photo" class="note-btn note-btn--primary" @tap="usePhoto">使用照片</button>
        <button v-else class="note-btn note-btn--primary" :disabled="!ready" aria-label="拍摄照片" @tap="takePhoto">拍摄照片</button>
      </view>
    </template>
  </NoteSheet>
</template>

<style scoped lang="scss">
.note-camera { padding-bottom: var(--note-space-md); }
.note-camera__preview {
  display: grid;
  place-items: center;
  height: min(44vh, 440px);
  overflow: hidden;
  border-radius: var(--note-radius-lg);
  background: #000;
}
.note-camera__preview :deep(video), .note-camera__preview image { width: 100%; height: 100%; object-fit: contain; }
.note-camera__message { display: block; padding-top: 12px; color: var(--note-text-2); font-size: var(--note-font-footnote); }
.note-camera__actions { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.note-camera__actions button { min-height: 44px; }
</style>
