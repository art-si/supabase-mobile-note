<script lang="ts">
// #ifdef H5
// Closing a sheet can overlap the opening of the next one.
const scrollLockOwners = new Set<string>()
// #endif
</script>

<script setup lang="ts">
// #ifdef MP-WEIXIN
import { useWeixinBackLayer } from '@/vendor/mobile-pro/root-back'
// #endif
import { computed, getCurrentInstance, nextTick, onUnmounted, ref, useSlots, watch } from 'vue'
// #ifdef H5
import { onActivated, onDeactivated } from 'vue'
import { trackVisualKeyboard } from '@/utils/visualKeyboard'
// #endif
import NoteIcon from './NoteIcon.vue'
import { projectMomentum, rubberband, spring } from '@/utils/spring'
import { getSystemInsets } from '@/utils/systemInsets'

const props = withDefaults(
  defineProps<{
    show: boolean
    title?: string
    label?: string
    zIndex?: number
  }>(),
  { title: '', label: '', zIndex: 60 }
)

const emit = defineEmits<{ 'update:show': [value: boolean] }>()
// #ifdef MP-WEIXIN
useWeixinBackLayer(() => props.show, requestClose)
// #endif

const instance = getCurrentInstance()
const panelId = `note-sheet-${instance?.uid}`
const slots = useSlots()
const { bottom: safeBottom } = getSystemInsets()
const mounted = ref(false)
const scrimOn = ref(false)
const offset = ref<number | null>(null)
const dragging = ref(false)
const keyboardStyle = ref<Record<string, string>>({})

let panelHeight = 0
let cancelSpring: (() => void) | null = null
let startY = 0
let dragOffset = 0
let lastY = 0
let lastTime = 0
let velocity = 0
let mouseDown = false
let openSequence = 0
let lastTouchTime = 0

const panelStyle = computed(() =>
  offset.value === null ? undefined : { transform: `translate3d(0, ${offset.value}px, 0)` }
)
const dialogLabel = computed(() => props.label || props.title || '弹出面板')

function measure() {
  return new Promise<number>((resolve) => {
    uni
      .createSelectorQuery()
      .in(instance)
      .select('.note-sheet__panel')
      .boundingClientRect((rect) => {
        const height = Array.isArray(rect) ? rect[0]?.height : rect?.height
        resolve(height || 420)
      })
      .exec()
  })
}

// #ifdef H5
let previousFocus: HTMLElement | null = null
let pageActive = true
const measureKeyboard = trackVisualKeyboard()

function syncKeyboardViewport() {
  const panel = document.getElementById(panelId)
  const field = document.activeElement
  const editing = Boolean(props.show && panel?.contains(field) && field?.matches('input, textarea, [contenteditable="true"]'))
  const keyboard = measureKeyboard(editing)
  keyboardStyle.value = keyboard.open ? {
    '--note-sheet-viewport-top': `${keyboard.top}px`,
    '--note-sheet-viewport-bottom': `${keyboard.bottom}px`,
    '--note-sheet-bottom-padding': '0px'
  } : {}
  if (!keyboard.open || !(field instanceof HTMLElement) || !panel) return

  void nextTick(() => {
    if (document.activeElement !== field) return
    const body = panel.querySelector<HTMLElement>('.note-sheet__body')
    if (!body?.contains(field)) return
    const visible = body.getBoundingClientRect()
    const focused = field.getBoundingClientRect()
    if (focused.bottom > visible.bottom) body.scrollTop += focused.bottom - visible.bottom + 8
    else if (focused.top < visible.top) body.scrollTop -= visible.top - focused.top + 8
  })
}

onActivated(() => {
  pageActive = true
  if (mounted.value) lockPageScroll(true)
})
onDeactivated(() => {
  pageActive = false
  lockPageScroll(false)
})

function panelControls() {
  const panel = document.getElementById(panelId)
  return Array.from(panel?.querySelectorAll<HTMLElement>('button:not([disabled]), uni-button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex="0"]') || []).filter(element => element.getBoundingClientRect().height > 0)
}
function onKeydown(event: KeyboardEvent) {
  const scrims = document.querySelectorAll('.note-sheet__scrim--on')
  const top = scrims[scrims.length - 1]?.parentElement?.querySelector('.note-sheet__panel')
  if (top?.id !== panelId) return
  if (event.key === 'Escape') requestClose()
  if (event.key !== 'Tab') return
  const panel = document.getElementById(panelId)
  const controls = panelControls()
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first || !last) { event.preventDefault(); panel?.focus({ preventScroll: true }); return }
  if (!panel?.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) {
    event.preventDefault(); last.focus({ preventScroll: true })
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault(); first.focus({ preventScroll: true })
  }
}
// #endif

function lockPageScroll(lock: boolean) {
  // #ifdef H5
  if (lock && pageActive) {
    scrollLockOwners.add(panelId)
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', syncKeyboardViewport)
    window.visualViewport?.addEventListener('resize', syncKeyboardViewport)
    window.visualViewport?.addEventListener('scroll', syncKeyboardViewport)
    document.addEventListener('focusin', syncKeyboardViewport)
    document.addEventListener('focusout', syncKeyboardViewport)
    syncKeyboardViewport()
  } else {
    scrollLockOwners.delete(panelId)
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('resize', syncKeyboardViewport)
    window.visualViewport?.removeEventListener('resize', syncKeyboardViewport)
    window.visualViewport?.removeEventListener('scroll', syncKeyboardViewport)
    document.removeEventListener('focusin', syncKeyboardViewport)
    document.removeEventListener('focusout', syncKeyboardViewport)
    keyboardStyle.value = {}
  }
  document.body.classList.toggle('note-sheet-scroll-locked', scrollLockOwners.size > 0)
  // #endif
  void lock
}

async function open() {
  const sequence = ++openSequence
  cancelSpring?.()
  const wasMounted = mounted.value
  // #ifdef H5
  if (!wasMounted) previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  // #endif
  mounted.value = true
  lockPageScroll(true)
  await nextTick()
  panelHeight = await measure()
  if (sequence !== openSequence || !props.show) return
  const start = wasMounted ? offset.value ?? 0 : panelHeight
  offset.value = start
  scrimOn.value = true
  // #ifdef H5
  for (const control of panelControls()) if (control.tabIndex < 0) control.tabIndex = 0
  document.getElementById(panelId)?.focus({ preventScroll: true })
  // #endif
  cancelSpring = spring(start, 0, {
    damping: 1,
    response: 0.32,
    onUpdate: (value) => {
      offset.value = value
    }
  })
}

function close() {
  openSequence += 1
  if (!mounted.value) return
  cancelSpring?.()
  dragging.value = false
  scrimOn.value = false
  const target = panelHeight || 420
  cancelSpring = spring(offset.value ?? 0, target, {
    damping: 1,
    response: 0.3,
    velocity: Math.max(0, velocity),
    onUpdate: (value) => {
      offset.value = value
    },
    onRest: () => {
      mounted.value = false
      offset.value = null
      velocity = 0
      lockPageScroll(false)
      // #ifdef H5
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
      previousFocus = null
      // #endif
    }
  })
}

function requestClose() {
  emit('update:show', false)
}

watch(() => props.show, (value) => (value ? void open() : close()), { immediate: true })

onUnmounted(() => {
  openSequence += 1
  cancelSpring?.()
  lockPageScroll(false)
  // #ifdef H5
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mouseup', onMouseUp)
  // #endif
})

function beginDrag(y: number) {
  cancelSpring?.()
  dragging.value = true
  startY = y
  lastY = y
  lastTime = Date.now()
  velocity = 0
  if (offset.value === null) offset.value = 0
  dragOffset = offset.value
}

function moveDrag(y: number) {
  if (!dragging.value) return
  const now = Date.now()
  const dt = Math.max(1, now - lastTime)
  velocity = ((y - lastY) / dt) * 1000
  lastY = y
  lastTime = now
  const delta = dragOffset + y - startY
  offset.value = delta >= 0 ? delta : rubberband(delta, 180)
}

async function endDrag(cancelled = false) {
  if (!dragging.value) return
  dragging.value = false
  if (Date.now() - lastTime > 80) velocity = 0
  const current = offset.value ?? 0
  const projected = current + projectMomentum(velocity, 0.99)
  if (!cancelled && (projected > (panelHeight || 420) * 0.32 || velocity > 900)) {
    requestClose()
    await nextTick()
    if (!props.show) return
  }
  cancelSpring = spring(current, 0, {
    damping: 0.9,
    response: 0.32,
    velocity,
    onUpdate: (value) => {
      offset.value = value
    }
  })
}

function onMouseDown(event: MouseEvent) {
  if (event.button !== 0 || Date.now() - lastTouchTime < 800) return
  mouseDown = true
  beginDrag(event.clientY)
  // #ifdef H5
  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mouseup', onMouseUp, { once: true })
  // #endif
}
function onMouseMove(event: MouseEvent) {
  if (!mouseDown) return
  moveDrag(event.clientY)
}
function onMouseUp() {
  if (!mouseDown) return
  mouseDown = false
  // #ifdef H5
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mouseup', onMouseUp)
  // #endif
  endDrag()
}
function onTouchStart(event: TouchEvent) {
  lastTouchTime = Date.now()
  const touch = event.touches[0]
  if (touch) beginDrag(touch.clientY)
}
function onTouchMove(event: TouchEvent) {
  const touch = event.touches[0]
  if (touch) moveDrag(touch.clientY)
}
function onTouchEnd() {
  endDrag()
}
function onTouchCancel() {
  endDrag(true)
}
</script>

<template>
  <view v-if="mounted" class="note-sheet" :style="[keyboardStyle, { zIndex }]">
    <view
      class="note-sheet__scrim"
      :class="{ 'note-sheet__scrim--on': scrimOn }"
      aria-hidden="true"
      @tap="requestClose"
      @touchmove.stop.prevent
    />
    <view
      :id="panelId"
      class="note-sheet__panel"
      tabindex="-1"
      :style="[panelStyle, { '--note-sheet-safe-bottom': `${safeBottom}px` }]"
      role="dialog"
      aria-modal="true"
      :aria-label="dialogLabel"
    >
      <view
        class="note-sheet__grip"
        aria-hidden="true"
        @mousedown="onMouseDown"
        @touchstart="onTouchStart"
        @touchmove.stop.prevent="onTouchMove"
        @touchend="onTouchEnd"
        @touchcancel="onTouchCancel"
      >
        <view class="note-sheet__grip-bar" />
      </view>

      <view class="note-sheet__head">
        <view class="note-sheet__heading">
          <slot name="title-icon" />
          <text class="note-sheet__title">{{ title }}</text>
        </view>
        <button
          class="note-sheet__close"
          role="button"
          tabindex="0"
          aria-label="关闭面板"
          @tap="requestClose"
          @keydown.enter.prevent="requestClose"
          @keydown.space.prevent="requestClose"
        >
          <NoteIcon name="close" size="30rpx" />
        </button>
      </view>

      <!-- #ifdef H5 -->
      <view class="note-sheet__body">
        <slot />
      </view>
      <!-- #endif -->
      <!-- #ifndef H5 -->
      <scroll-view class="note-sheet__body" scroll-y :show-scrollbar="false">
        <slot />
      </scroll-view>
      <!-- #endif -->

      <view v-if="slots.footer" class="note-sheet__footer">
        <slot name="footer" />
      </view>
    </view>
  </view>
</template>

<style scoped lang="scss">
.note-sheet {
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  top: var(--note-sheet-viewport-top, 0px);
  bottom: var(--note-sheet-viewport-bottom, 0px);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding-right: var(--note-inset-right, env(safe-area-inset-right));
  padding-left: var(--note-inset-left, env(safe-area-inset-left));
}

.note-sheet__scrim {
  position: absolute;
  inset: 0;
  background: var(--note-scrim);
  opacity: 0;
  transition: opacity var(--note-duration-sheet) var(--note-ease-sheet);
}

.note-sheet__scrim--on {
  opacity: 1;
}

.note-sheet__panel {
  outline: none;
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 640px;
  max-height: 86vh;
  max-height: 86dvh;
  max-height: min(86dvh, calc(100% - var(--note-inset-top, env(safe-area-inset-top)) - 12px));
  padding-bottom: var(--note-sheet-bottom-padding, max(var(--note-inset-bottom, env(safe-area-inset-bottom)), var(--note-sheet-safe-bottom, 0px)));
  border-radius: var(--note-radius-xl) var(--note-radius-xl) 0 0;
  background: var(--note-surface);
  box-shadow: var(--note-shadow-floating);
  transform: translate3d(0, 100%, 0);
  will-change: transform;
}

.note-sheet__grip {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding-top: var(--note-space-xs);
  touch-action: none;
  cursor: grab;
}

.note-sheet__grip-bar {
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: var(--note-separator-strong);
}

.note-sheet__head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: var(--note-space-sm);
  padding: var(--note-space-xs) var(--note-content-inset);
}

.note-sheet__heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.note-sheet__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--note-text);
  font-size: var(--note-font-title3);
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: var(--note-track-title);
}

.note-sheet__close {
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
  transition: background-color var(--note-duration-fast) var(--note-ease);
}

.note-sheet__close::after {
  border: 0;
}

.note-sheet__close:active {
  background: var(--note-fill-2);
}

.note-sheet__body {
  box-sizing: border-box;
  flex: 1 1 auto;
  min-height: 0;
  padding-inline: var(--note-content-inset);
  overflow: hidden;
  max-height: 68vh;
  max-height: 68dvh;
  overscroll-behavior: contain;
}

/* #ifdef H5 */
:global(body.note-sheet-scroll-locked) {
  overflow-y: hidden;
}

.note-sheet__body {
  overflow-y: auto;
  scrollbar-width: none;
}

.note-sheet__body::-webkit-scrollbar {
  display: none;
}
/* #endif */

.note-sheet__footer {
  flex: none;
  position: relative;
  z-index: 1;
  background: var(--note-surface);
  padding: var(--note-space-md) var(--note-content-inset);
  border-top: 1rpx solid var(--note-separator);
}

@media (prefers-reduced-motion: reduce) {
  .note-sheet__scrim {
    transition-duration: 120ms;
  }
}
</style>
