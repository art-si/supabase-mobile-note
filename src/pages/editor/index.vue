<script setup lang="ts">
import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { computed, getCurrentInstance, reactive, ref, shallowRef, watch } from 'vue'
import { onBackPress, onLoad, onUnload } from '@dcloudio/uni-app'
import { removeLocalNoteImages, resolveLocalNoteImage, saveLocalNoteImage } from '@/api/localNoteImages'
import NoteRecordTemplate from '@/components/common/NoteRecordTemplate.vue'
import NoteRecordIcon from '@/components/common/NoteRecordIcon.vue'
import { recordTemplates, type RecordTemplate } from '@/components/common/recordTemplates'
import NoteIcon from '@/components/common/NoteIcon.vue'
import NoteTag from '@/components/common/NoteTag.vue'
import NoteNavBar from '@/components/common/NoteNavBar.vue'
import NoteEmojiPanel from '@/components/common/NoteEmojiPanel.vue'
import NoteSheet from '@/components/common/NoteSheet.vue'
import NoteCalendar from '@/components/common/NoteCalendar.vue'
import NoteActionSheet from '@/components/common/NoteActionSheet.vue'
// #ifdef H5
import NoteCamera from '@/components/common/NoteCamera.vue'
import { trackVisualKeyboard } from '@/utils/visualKeyboard'
// #endif
import NoteAssistant from '@/components/common/NoteAssistant.vue'
import { createNoteBatch, getCloudNote } from '@/api/notes'
import type { AssistantEntry } from '@/api/noteAssistant'
import { useNoteAssistant } from '@/composables/useNoteAssistant'
import { getUserFacingErrorMessage } from '@/api/supabase'
import {
  MAX_NOTE_IMAGES,
  MAX_NOTE_IMAGE_BYTES,
  chooseNoteImages,
  type ChosenImage,
  type ImageSource
} from '@/api/noteImages'
import type { Note, NoteMood } from '@/api/types'
import { usePageTheme } from '@/composables/usePageTheme'
import { useAuthStore } from '@/stores/auth'
import { useNotesStore } from '@/stores/notes'
import { useStorageModeStore } from '@/stores/storageMode'
import { formatDateTime, formatTime, dayKey, parseDayKey } from '@/utils/format'
import { haptic } from '@/utils/haptic'
import { AI_NOTE_LABEL, editorInitialHtml, hasAiNoteOrigin, htmlToPlainText, legacyToHtml } from '@/utils/richText'
import { getSystemInsets } from '@/utils/systemInsets'
import { readEditorDraft, saveEditorDraft, clearEditorDraft } from '@/api/editorDrafts'

const MAX_LENGTH = 5000
const MAX_TAGS = 8
const MAX_TAG_LENGTH = 20
const instance = getCurrentInstance()

interface EditorContext {
  format(name: string, value?: unknown): void
  insertText(options: { text: string }): void
  setContents(options: { html?: string }): void
  getContents(options: { success: (result: { html: string; text: string }) => void; fail?: () => void }): void
  blur(): void
}

interface Attachment {
  key: string
  localPath: string
  objectPath: string
  status: 'uploading' | 'done' | 'error'
  progress: number
}

const { themeName, themeClass, isDark } = usePageTheme()
const auth = useAuthStore()
const store = useNotesStore()
const storage = useStorageModeStore()
const { available: aiAvailable, cloudToken } = useNoteAssistant()
const aiOpen = ref(false)
const aiError = ref('')
const { top: statusInset, bottom: safeBottom } = getSystemInsets()

const noteId = ref('')
const original = ref<Note | null>(null)
const isAiNote = computed(() => hasAiNoteOrigin(original.value?.content ?? ''))
const mood = ref<NoteMood>('calm')
const tags = ref<string[]>([])
const tagInput = ref('')
const tagOpen = ref(false)
const imageSourceOpen = ref(false)
const cameraOpen = ref(false)
const dateTimeOpen = ref(false)
const quickOpen = ref(false)
const templateOpen = ref(false)
const activeTemplate = ref<RecordTemplate>(recordTemplates[0])

function openQuickStart(phrase: string, template?: RecordTemplate) {
  if (!editorCtx.value) return
  if (!template) {
    insertPhrase(phrase)
    return
  }
  activeTemplate.value = template
  hideKeyboard()
  templateOpen.value = true
}

function insertTemplate(text: string, tag: RecordTemplate['kind']) {
  editorCtx.value?.insertText({ text })
  if (!tags.value.includes(tag) && tags.value.length < MAX_TAGS) tags.value.push(tag)
}
const phraseInput = ref('')
const quickPhrases = ref(readQuickPhrases())
const quickStarts = computed(() =>
  [...new Set([...quickPhrases.value, '用药'])].map(phrase => {
    const kind = phrase.replace(/[:：]$/, '')
    return { phrase, template: recordTemplates.find(template => template.kind === kind) }
  })
)
const draftReady = ref(false)
const draftStatus = ref('')
const draftRestored = ref(false)
let draftTimer: ReturnType<typeof setTimeout> | null = null
const confirmOpen = ref(false)
const confirmAction = ref<'discard' | 'delete'>('discard')
const saving = ref(false)
const deleting = ref(false)
const createdAt = ref(new Date().toISOString())
const dateTimeDraft = ref(createdAt.value)
const dateValue = computed(() => dayKey(dateTimeDraft.value))
const timeValue = computed(() => formatTime(dateTimeDraft.value))

const html = ref('')
const plainText = ref('')
const textLength = computed(() => plainText.value.length)
const formats = ref<Record<string, unknown>>({})
// WeChat sends editor commands across its native bridge. Vue proxies cannot be cloned there.
const editorCtx = shallowRef<EditorContext | null>(null)
const attachments = ref<Attachment[]>([])
const emojiOpen = ref(false)
const keyboardOpen = ref(false)

let keySeed = 0
let persisted = false
let allowExit = false
let disposed = false

const isEdit = computed(() => Boolean(noteId.value))
const showQuickStarts = computed(() => !isEdit.value && !plainText.value.trim())
const suggestedTags = computed(() => {
  const selected = new Set(tags.value.map((tag) => tag.toLocaleLowerCase()))
  const counts = new Map<string, { label: string; count: number }>()
  for (const note of [...store.notes, ...store.dayNotes]) {
    for (const tag of note.tags ?? []) {
      const key = tag.toLocaleLowerCase()
      if (selected.has(key)) continue
      const current = counts.get(key)
      counts.set(key, { label: current?.label ?? tag, count: (current?.count ?? 0) + 1 })
    }
  }
  const recent = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
    .slice(0, 6)
    .map((item) => item.label)
  if (recent.length) return recent
  return ['生活', '家人', '旅行', '工作'].filter((tag) => !selected.has(tag.toLocaleLowerCase()))
})
const doneImages = computed(() => attachments.value.filter((item) => item.status === 'done'))
const mediaBusy = computed(() => attachments.value.some((item) => item.status !== 'done'))
const overLimit = computed(() => textLength.value > MAX_LENGTH)
const canSave = computed(
  () =>
    Boolean(editorCtx.value) &&
    !saving.value &&
    !deleting.value &&
    !mediaBusy.value &&
    !overLimit.value &&
    (plainText.value.trim().length > 0 || doneImages.value.length > 0)
)
const dirty = computed(() => {
  const imagesChanged =
    attachments.value.length !== (original.value?.images.length ?? 0) ||
    attachments.value.some((item) => item.status !== 'done' || !original.value?.images.includes(item.objectPath))
  if (original.value) {
    return (
      html.value !== editorInitialHtml(original.value.content) ||
      tags.value.join('\u0000') !== (original.value.tags ?? []).join('\u0000') ||
      createdAt.value !== original.value.createdAt ||
      imagesChanged
    )
  }
  return plainText.value.trim().length > 0 || tags.value.length > 0 || attachments.value.length > 0
})

const keyboardOffset = ref(0)
const toolbarBottom = computed(() => `${emojiOpen.value ? 0 : keyboardOffset.value}px`)
const editorViewportStyle = ref<Record<string, string>>({})
const toolbarInset = computed(() => keyboardOpen.value && !emojiOpen.value ? '0px' : 'var(--note-inset-bottom)')
const toolbarTopInset = computed(() => `calc(${toolbarBottom.value} + 50px + ${toolbarInset.value})`)

// #ifdef MP-WEIXIN
// Android WeChat already moves fixed controls when the native editor opens the keyboard.
let nativeKeyboardResize = false
try {
  nativeKeyboardResize = uni.getDeviceInfo?.().platform === 'android'
} catch (error) {
  console.warn('[editor] device information unavailable', error)
}
// #endif

function onKeyboardHeightChange(result: { height: number }) {
  const height = emojiOpen.value ? 0 : Math.max(0, result.height)
  keyboardOpen.value = height > 0
  keyboardOffset.value = height
  // #ifdef MP-WEIXIN
  if (nativeKeyboardResize) keyboardOffset.value = 0
  // #endif
}

function updateCreatedDate(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(dateTimeDraft.value)
  date.setFullYear(year!, month! - 1, day!)
  dateTimeDraft.value = new Date(Math.min(date.getTime(), Date.now())).toISOString()
}

function updateCreatedTime(value: string) {
  const [hour, minute] = value.split(':').map(Number)
  const date = new Date(dateTimeDraft.value)
  date.setHours(hour!, minute!, 0, 0)
  dateTimeDraft.value = new Date(Math.min(date.getTime(), Date.now())).toISOString()
}

// #ifdef H5
const measureKeyboard = trackVisualKeyboard()
// H5 运行时没有 onKeyboardHeightChange，用 visualViewport推算键盘高度。
function syncKeyboardHeight() {
  const viewport = window.visualViewport
  if (!viewport) return
  // #ifdef HARMONY_SHELL
  // After a system picker ArkWeb can pan a layout taller than the visible Web view.
  if (viewport.width > 0 && viewport.height > 0) {
    editorViewportStyle.value = {
      '--editor-viewport-left': `${viewport.offsetLeft}px`,
      '--editor-viewport-top': `${viewport.offsetTop}px`,
      '--editor-viewport-width': `${viewport.width}px`,
      '--editor-viewport-height': `${viewport.height}px`
    }
  }
  // #endif
  const editing = document.activeElement?.matches('#note-editor [contenteditable="true"]') ?? false
  const keyboard = measureKeyboard(editing)
  // #ifndef HARMONY_SHELL
  keyboardOffset.value = keyboard.open ? keyboard.bottom : 0
  // #endif
  keyboardOpen.value = keyboard.open
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (!dirty.value || persisted || allowExit) return
  event.preventDefault()
  event.returnValue = ''
}
// #endif

onLoad(async (query) => {
  // #ifdef H5
  if (window.NoteHarmony) window.addEventListener('note-camera-unavailable', openCamera)
  // #endif
  if (storage.mode === 'cloud') await storage.initialize()
  // #ifndef H5
  uni.onKeyboardHeightChange(onKeyboardHeightChange)
  // #endif
  // #ifdef H5
  window.visualViewport?.addEventListener('resize', syncKeyboardHeight)
  window.visualViewport?.addEventListener('scroll', syncKeyboardHeight)
  window.addEventListener('resize', syncKeyboardHeight)
  document.addEventListener('focusin', syncKeyboardHeight)
  document.addEventListener('focusout', syncKeyboardHeight)
  syncKeyboardHeight()
  window.addEventListener('beforeunload', beforeUnload)
  // #endif
  const id = query?.id
  if (!id) {
    if (typeof query?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.day)) {
      const date = parseDayKey(query.day)
      if (Number.isFinite(date.getTime()) && dayKey(date.toISOString()) === query.day) {
        const now = new Date()
        date.setHours(now.getHours(), now.getMinutes(), 0, 0)
        createdAt.value = date.toISOString()
      }
    }
    restoreTextDraft()
    return
  }
  let found = [...store.notes, ...store.dayNotes].find((note) => note.id === id)
  if (!found && storage.mode === 'cloud') {
    try {
      const token = await store.requireToken()
      if (!auth.user?.id) throw new UserFacingError('请重新登录云端')
      found = await getCloudNote(token, auth.user.id, id)
    } catch (error) {
      uni.showToast({ title: getUserFacingErrorMessage(error, '无法打开云端笔记'), icon: 'none' })
      setTimeout(() => uni.navigateBack(), 600)
      return
    }
  }
  if (!found) {
    uni.showToast({ title: '笔记不存在', icon: 'none' })
    setTimeout(() => uni.navigateBack(), 600)
    return
  }
  noteId.value = found.id
  original.value = found
  mood.value = found.mood
  tags.value = [...(found.tags ?? [])]
  createdAt.value = found.createdAt
  attachments.value = found.images.map((path) =>
    reactive<Attachment>({ key: path, localPath: '', objectPath: path, status: 'done', progress: 100 })
  )
  setEditorContent(found.content)
  restoreTextDraft()
  void store.resolveImages([found])
})

onUnload(() => {
  if (draftTimer) clearTimeout(draftTimer)
  if (!persisted && !allowExit) persistTextDraft()
  disposed = true
  // #ifndef H5
  uni.offKeyboardHeightChange(onKeyboardHeightChange)
  // #endif
  // #ifdef H5
  window.removeEventListener('note-camera-unavailable', openCamera)
  window.visualViewport?.removeEventListener('resize', syncKeyboardHeight)
  window.visualViewport?.removeEventListener('scroll', syncKeyboardHeight)
  window.removeEventListener('beforeunload', beforeUnload)
  window.removeEventListener('resize', syncKeyboardHeight)
  document.removeEventListener('focusin', syncKeyboardHeight)
  document.removeEventListener('focusout', syncKeyboardHeight)
  const root = document.querySelector('#note-editor .ql-editor')
  root?.removeEventListener('input', syncEditorFromDom)
  root?.removeEventListener('compositionend', syncEditorFromDom)
  // #endif
  if (!persisted) cleanupUnsavedImages()
})

onBackPress(() => {
  if (persisted || allowExit) return false
  if (saving.value || deleting.value) return true
  if (aiOpen.value) { aiOpen.value = false; return true }
  const panel = [confirmOpen, cameraOpen, imageSourceOpen, dateTimeOpen, quickOpen, tagOpen, emojiOpen].find(item => item.value)
  if (panel) {
    panel.value = false
    return true
  }
  if (!dirty.value) return false
  cancel()
  return true
})

const draftKey = computed(() => `note-text-draft:${storage.mode}:${auth.user?.id || 'local'}:${noteId.value || 'new'}`)

function restoreTextDraft() {
  const draft = readEditorDraft(draftKey.value)
  if (draft && draft.originalUpdatedAt === (original.value?.updatedAt || '')) {
    setEditorContent(draft.html)
    tags.value = draft.tags
    createdAt.value = draft.createdAt
    draftRestored.value = true
    draftStatus.value = '文字草稿已保存在本机'
  }
  draftReady.value = true
}

function persistTextDraft() {
  if (!draftReady.value || persisted || allowExit) return false
  try {
    if (!dirty.value || (!plainText.value.trim() && !tags.value.length)) {
      clearEditorDraft(draftKey.value)
      draftStatus.value = ''
      return false
    }
    saveEditorDraft(draftKey.value, { html: html.value, tags: tags.value, createdAt: createdAt.value, originalUpdatedAt: original.value?.updatedAt || '' })
    draftStatus.value = '文字草稿已保存在本机'
    return true
  } catch (error) {
    console.warn('[editor] draft write failed', error)
    draftStatus.value = '草稿保存失败，请及时完成'
    return false
  }
}

function clearTextDraft() {
  if (draftTimer) clearTimeout(draftTimer)
  try { clearEditorDraft(draftKey.value) } catch (error) { console.warn('[editor] draft cleanup failed', error) }
}

watch([html, tags, createdAt], () => {
  if (!draftReady.value || persisted || allowExit) return
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = setTimeout(persistTextDraft, 500)
}, { deep: true })

function readQuickPhrases(): string[] {
  try {
    const value: unknown = uni.getStorageSync('note-quick-phrases')
    if (Array.isArray(value) && value.length <= 8 && value.every(item => typeof item === 'string' && item.length <= 30)) return value
  } catch (error) {
    console.warn('[editor] phrase read failed', error)
  }
  return recordTemplates.filter(template => template.kind !== '用药').map(template => template.kind + '：')
}

function persistQuickPhrases() {
  try { uni.setStorageSync('note-quick-phrases', [...quickPhrases.value]) }
  catch (error) { console.warn('[editor] phrase write failed', error); uni.showToast({ title: '短语保存失败，请重试', icon: 'none' }) }
}

function insertPhrase(phrase: string) {
  editorCtx.value?.insertText({ text: phrase })
  quickOpen.value = false
  haptic('light')
}

function addPhrase() {
  const phrase = phraseInput.value.trim()
  if (!phrase || quickPhrases.value.length >= 8 || quickPhrases.value.includes(phrase)) return
  quickPhrases.value = [...quickPhrases.value, phrase]
  phraseInput.value = ''
  persistQuickPhrases()
}

function removePhrase(phrase: string) {
  quickPhrases.value = quickPhrases.value.filter(item => item !== phrase)
  persistQuickPhrases()
}

function onEditorReady() {
  // #ifdef H5
  // Android paste/composition can reach the DOM before Quill emits input.
  const root = document.querySelector('#note-editor .ql-editor')
  root?.addEventListener('input', syncEditorFromDom)
  root?.addEventListener('compositionend', syncEditorFromDom)
  // #endif
  uni
    .createSelectorQuery()
    .in(instance)
    .select('#note-editor')
    .context((result) => {
      const context = (result as unknown as { context: EditorContext }).context
      editorCtx.value = context
      if (html.value) {
        context.setContents({ html: html.value })
      }
    })
    .exec()
}

// #ifdef H5
function syncEditorFromDom() {
  requestAnimationFrame(() => {
    if (disposed) return
    const root = document.querySelector<HTMLElement>('#note-editor .ql-editor')
    if (root) onEditorInput({ detail: { html: root.innerHTML, text: root.innerText } })
  })
}
// #endif

function setEditorContent(content: string) {
  const initialHtml = editorInitialHtml(content)
  html.value = initialHtml
  plainText.value = htmlToPlainText(initialHtml)

  // The route data and native editor can become ready in either order.
  // Keep the model as the source of truth and hydrate immediately when possible.
  editorCtx.value?.setContents({ html: initialHtml })
}

function onEditorInput(event: { detail: { html: string; text: string } }) {
  plainText.value = event.detail.text.replace(/\n$/, '')
  html.value = event.detail.html || legacyToHtml(plainText.value)
}

function onStatusChange(event: { detail: Record<string, unknown> }) {
  formats.value = event.detail
}

function toggleBold() {
  editorCtx.value?.format('bold')
}

function openDateTime() {
  dateTimeDraft.value = new Date(Math.min(new Date(createdAt.value).getTime(), Date.now())).toISOString()
  hideKeyboard()
  emojiOpen.value = false
  dateTimeOpen.value = true
}

function confirmDateTime() {
  createdAt.value = new Date(Math.min(new Date(dateTimeDraft.value).getTime(), Date.now())).toISOString()
  haptic('light')
}

function hideKeyboard() {
  editorCtx.value?.blur()
  // #ifdef MP-WEIXIN
  if (keyboardOpen.value) uni.hideKeyboard()
  // #endif
}

function toggleEmoji() {
  emojiOpen.value = !emojiOpen.value
  if (!emojiOpen.value) return
  hideKeyboard()
  keyboardOpen.value = false
  keyboardOffset.value = 0
}

function onEmojiPick(emoji: string) {
  emojiOpen.value = false
  editorCtx.value?.insertText({ text: emoji })
}

function removeTag(tag: string) {
  tags.value = tags.value.filter((item) => item !== tag)
  haptic('light')
}

function addTag() {
  const tag = tagInput.value.trim().replace(/\s+/g, ' ').slice(0, MAX_TAG_LENGTH)
  if (!tag) return
  if (tags.value.some((item) => item.toLocaleLowerCase() === tag.toLocaleLowerCase())) {
    uni.showToast({ title: '这个标签已经添加过了', icon: 'none' })
    return
  }
  if (tags.value.length >= MAX_TAGS) {
    uni.showToast({ title: `最多添加 ${MAX_TAGS} 个标签`, icon: 'none' })
    return
  }
  tags.value = [...tags.value, tag]
  tagInput.value = ''
  haptic('light')
}

function addSuggestedTag(tag: string) {
  tagInput.value = tag
  addTag()
}

function addImages() {
  const remaining = MAX_NOTE_IMAGES - attachments.value.length
  if (remaining <= 0) {
    uni.showToast({ title: `最多 ${MAX_NOTE_IMAGES} 张图片`, icon: 'none' })
    return
  }
  hideKeyboard()
  emojiOpen.value = false
  imageSourceOpen.value = true
}

async function selectImageSource(value: string) {
  if (value !== 'camera' && value !== 'album') return
  const source: ImageSource = value
  const remaining = MAX_NOTE_IMAGES - attachments.value.length
  if (remaining <= 0) return
  try {
    addSelectedImages(await chooseNoteImages(remaining, source))
  } catch (error) {
    uni.showToast({ title: getUserFacingErrorMessage(error, '选择图片失败'), icon: 'none' })
  } finally {
    // #ifdef HARMONY_SHELL
    if (!disposed) {
      hideKeyboard()
      syncKeyboardHeight()
    }
    // #endif
  }
}

// #ifdef H5
function openCamera() {
  if (!disposed && attachments.value.length < MAX_NOTE_IMAGES) cameraOpen.value = true
}

function useCameraPhoto(file: ChosenImage) {
  cameraOpen.value = false
  addSelectedImages([file])
}
// #endif

function addSelectedImages(chosen: ChosenImage[]) {
  if (disposed) return
  for (const file of chosen.slice(0, MAX_NOTE_IMAGES - attachments.value.length)) {
    if (file.size > MAX_NOTE_IMAGE_BYTES) {
      uni.showToast({ title: '单张图片不能超过 10MB，已跳过', icon: 'none' })
      continue
    }
    const attachment = reactive<Attachment>({
      key: `img-${++keySeed}`,
      localPath: file.path,
      objectPath: '',
      status: 'uploading',
      progress: 0
    })
    attachments.value = [...attachments.value, attachment]
    void startUpload(attachment)
  }
}

async function startUpload(attachment: Attachment) {
  try {
    const objectPath = await saveLocalNoteImage(attachment.localPath)
    // #ifndef H5
    // saveFile moves the temporary file. Both the thumbnail and the gallery need its new path.
    const savedPath = await resolveLocalNoteImage(objectPath)
    // #endif
    if (disposed || !attachments.value.includes(attachment)) {
      await removeLocalNoteImages([objectPath])
      return
    }
    attachment.objectPath = objectPath
    // #ifndef H5
    attachment.localPath = savedPath
    // #endif
    attachment.status = 'done'
    attachment.progress = 100
  } catch {
    if (!disposed) attachment.status = 'error'
  }
}

function retryUpload(attachment: Attachment) {
  attachment.status = 'uploading'
  attachment.progress = 0
  void startUpload(attachment)
}

function cleanupUnsavedImages() {
  const paths = attachments.value
    .filter((item) => item.objectPath && !original.value?.images.includes(item.objectPath))
    .map((item) => item.objectPath)
  if (paths.length) void removeLocalNoteImages(paths).catch(() => {})
}

function removeAttachment(attachment: Attachment) {
  attachments.value = attachments.value.filter((item) => item.key !== attachment.key)
  if (attachment.objectPath && !original.value?.images.includes(attachment.objectPath)) {
    void removeLocalNoteImages([attachment.objectPath]).catch(() => {})
  }
}

function attachmentUrl(attachment: Attachment) {
  return attachment.localPath || store.imageUrl(attachment.objectPath)
}

function previewAttachment(attachment: Attachment) {
  if (attachment.status === 'uploading') return
  if (attachment.status === 'error') {
    retryUpload(attachment)
    return
  }
  const urls = attachments.value.map(attachmentUrl).filter(Boolean)
  const current = attachmentUrl(attachment)
  if (!current || !urls.length) return
  uni.previewImage({ urls, current })
}

function cancel() {
  if (saving.value || deleting.value) return
  if (!dirty.value) {
    navigateToPreviousPage()
    return
  }
  confirmAction.value = 'discard'
  confirmOpen.value = true
}

function navigateToPreviousPage() {
  if (getCurrentPages().length > 1) return uni.navigateBack()
  return uni.reLaunch({ url: '/pages/timeline/index' })
}

async function save() {
  if (new Date(createdAt.value).getTime() > Date.now()) {
    uni.showToast({ title: '记录时间不能晚于当前时间', icon: 'none' })
    return
  }
  if (saving.value) return
  if (editorCtx.value) {
    await new Promise<void>((resolve) => {
      editorCtx.value!.getContents({
        success: (detail) => { onEditorInput({ detail }); resolve() },
        fail: () => resolve()
      })
    })
  }
  if (!canSave.value) return
  saving.value = true
  const content = html.value.trim() ? html.value : '<p><br></p>'
  const draft = {
    content: isAiNote.value ? AI_NOTE_LABEL + content : content,
    mood: mood.value,
    images: doneImages.value.map((item) => item.objectPath),
    tags: tags.value,
    createdAt: createdAt.value
  }
  try {
    if (isEdit.value) {
      await store.update(noteId.value, draft)
    } else {
      await store.create(draft)
    }
    persisted = true
    clearTextDraft()
    haptic('success')
    uni.showToast({ title: storage.mode === 'cloud' ? '已保存到本机，正在同步' : '已保存', icon: 'none', duration: 1000 })
    await navigateToPreviousPage()
  } catch (error) {
    uni.showToast({ title: getUserFacingErrorMessage(error, '保存失败，请稍后重试'), icon: 'none' })
  } finally {
    saving.value = false
  }
}

function openAi() {
  if (!aiAvailable.value || isEdit.value || attachments.value.length || saving.value) return
  hideKeyboard()
  emojiOpen.value = false
  aiError.value = ''
  aiOpen.value = true
}

async function saveAi(entries: AssistantEntry[]) {
  if (saving.value || !aiOpen.value || !entries.length) return
  saving.value = true
  aiError.value = ''
  try {
    const drafts = entries.map(entry => {
      const date = parseDayKey(entry.day)
      const [hour, minute] = (entry.time || formatTime(createdAt.value)).split(':').map(Number)
      date.setHours(hour ?? 0, minute ?? 0, 0, 0)
      const content = AI_NOTE_LABEL + '<p>' + legacyToHtml(entry.text.trim()) + '</p>'
      return { id: entry.id, content, mood: mood.value, images: [], tags: [...tags.value], createdAt: date.toISOString() }
    })
    await createNoteBatch(await cloudToken(), drafts)
    store.invalidateMonths()
    persisted = true
    aiOpen.value = false
    clearTextDraft()
    haptic('success')
    uni.showToast({ title: `已保存 ${drafts.length} 条笔记`, icon: 'none' })
    await navigateToPreviousPage()
  } catch (error) {
    aiError.value = getUserFacingErrorMessage(error, '保存失败，可以重试')
  } finally {
    saving.value = false
  }
}

function remove() {
  if (deleting.value) return
  confirmAction.value = 'delete'
  confirmOpen.value = true
}

async function confirmEditorAction() {
  if (confirmAction.value === 'discard') {
    allowExit = true
    clearTextDraft()
    navigateToPreviousPage()
    return
  }
  if (deleting.value) return
  deleting.value = true
  try {
    await store.remove(noteId.value)
    persisted = true
    clearTextDraft()
    haptic('success')
    uni.showToast({ title: '已移入回收站', icon: 'none', duration: 1000 })
    await navigateToPreviousPage()
  } catch (error) {
    uni.showToast({ title: getUserFacingErrorMessage(error, '删除失败，请稍后重试'), icon: 'none' })
  } finally {
    deleting.value = false
  }
}

function keepDraftAndExit() {
  if (!persistTextDraft()) {
    uni.showToast({ title: '草稿未能保存，请继续编辑', icon: 'none' })
    return
  }
  confirmOpen.value = false
  allowExit = true
  void navigateToPreviousPage()
}
</script>

<template>
  <wd-config-provider :theme="themeName">
    <view class="page editor-page" :class="[themeClass, { 'note-dark': isDark, 'editor-page--emoji': emojiOpen }]" :style="[editorViewportStyle, { '--note-status-inset': `${statusInset}px`, '--note-safe-bottom': `${safeBottom}px`, '--editor-toolbar-top-inset': toolbarTopInset }]">
      <NoteNavBar>
        <template #title>
          <button class="editor-date-title" role="button" tabindex="0" aria-label="修改笔记日期和时间"
            aria-haspopup="dialog" :aria-expanded="dateTimeOpen" @tap="openDateTime"
            @keydown.enter.prevent="openDateTime" @keydown.space.prevent="openDateTime">
            <view class="editor-date-title__pill">
              <NoteIcon name="calendar" :size="14" />
              <text class="editor-date-title__label">{{ formatDateTime(createdAt) }}</text>
              <NoteIcon class="editor-date-title__chevron" name="chevron-right" :size="10" />
            </view>
          </button>
        </template>
        <template #left>
          <wd-button class="editor-nav-btn" variant="text" size="medium" aria-label="取消编辑" :disabled="saving || deleting" @click="cancel">
            <NoteIcon name="back" size="40rpx" />
          </wd-button>
        </template>
        <template #right>
          <button
            class="editor-nav-btn editor-nav-btn--save"
            :disabled="!canSave"
            @tap="save"
          >
            {{ saving ? '保存中…' : '完成' }}
          </button>
        </template>
      </NoteNavBar>

      <view class="editor-body">
        <view v-if="draftRestored" class="editor-draft-restored" role="status">
          <text>已恢复上次未完成的文字</text><button aria-label="关闭草稿提示" @tap="draftRestored = false"><NoteIcon name="close" size="24rpx" /></button>
        </view>
        <view class="editor-paper">
          <editor
            id="note-editor"
            class="editor-richtext"
            :class="{ 'editor-richtext--empty': showQuickStarts }"
            placeholder="记录此刻的想法…"
            :read-only="saving || deleting"
            @ready="onEditorReady"
            @focus="emojiOpen = false"
            @input="onEditorInput"
            @statuschange="onStatusChange"
          />
          <view v-if="showQuickStarts" class="editor-quick-start" role="group" aria-label="快速开始记录">
            <button
              v-for="{ phrase, template } in quickStarts"
              :key="phrase"
              class="editor-quick-start__button"
              role="button"
              :tabindex="editorCtx ? 0 : -1"
              :aria-label="template?.kind ?? phrase"
              :aria-haspopup="template ? 'dialog' : undefined"
              :aria-disabled="!editorCtx"
              :disabled="!editorCtx"
              @mousedown.prevent
              @tap="openQuickStart(phrase, template)"
              @keydown.enter.prevent="openQuickStart(phrase, template)"
              @keydown.space.prevent="openQuickStart(phrase, template)"
            >
              <NoteRecordIcon v-if="template" :name="template.icon" />
              <NoteIcon v-else name="tag" :size="20" />
              <text class="editor-quick-start__label">{{ template?.kind ?? phrase }}</text>
            </button>
          </view>
          <view class="editor-input-actions">
            <text v-if="draftStatus" class="editor-draft-status" role="status">{{ draftStatus }}</text>
            <text class="editor-count" :class="{ 'editor-count--limit': overLimit }">{{ textLength }} / {{ MAX_LENGTH }}</text>
          </view>

          <view v-if="attachments.length" class="editor-media" role="group" aria-label="图片附件">
            <view class="editor-media__grid">
              <view v-for="item in attachments" :key="item.key" class="editor-media__item">
                <button
                  class="editor-media__preview"
                  role="button"
                  :tabindex="item.status === 'uploading' ? -1 : 0"
                  :aria-disabled="item.status === 'uploading'"
                  :aria-label="item.status === 'error' ? '重试上传' : '预览图片'"
                  @tap="previewAttachment(item)"
                  @keydown.enter.prevent="previewAttachment(item)"
                  @keydown.space.prevent="previewAttachment(item)"
                >
                  <image class="editor-media__img" :src="attachmentUrl(item)" mode="aspectFit" alt="待保存的笔记图片" />
                  <view v-if="item.status === 'uploading'" class="editor-media__mask">
                    <text>{{ item.progress }}%</text>
                  </view>
                  <view v-else-if="item.status === 'error'" class="editor-media__mask editor-media__mask--error">
                    <NoteIcon name="refresh" size="36rpx" />
                    <text>重试</text>
                  </view>
                </button>
                <button
                  class="editor-media__remove"
                  role="button"
                  tabindex="0"
                  aria-label="移除图片"
                  @tap="removeAttachment(item)"
                  @keydown.enter.prevent="removeAttachment(item)"
                  @keydown.space.prevent="removeAttachment(item)"
                >
                  <view class="editor-media__remove-icon" aria-hidden="true">
                    <NoteIcon name="close" :size="14" />
                  </view>
                </button>
              </view>
            </view>
            <button
              v-if="attachments.length < MAX_NOTE_IMAGES"
              class="note-btn note-btn--secondary editor-media__add"
              role="button"
              tabindex="0"
              aria-label="添加图片"
              @tap="addImages"
              @keydown.enter.prevent="addImages"
              @keydown.space.prevent="addImages"
            >
              <NoteIcon name="image" :size="18" class="editor-media__add-icon" />
              <text>添加图片</text>
            </button>
          </view>

          <view v-if="isAiNote || tags.length" class="editor-tags" aria-label="笔记标签">
            <NoteTag v-for="tag in tags" :key="tag" :label="tag" removable @remove="removeTag(tag)" />
            <NoteTag v-if="isAiNote" label="AI 生成" size="regular" />
          </view>
        </view>

        <button v-if="isEdit" class="editor-delete" :disabled="deleting" @tap="remove">
          <NoteIcon name="trash" size="30rpx" />
          {{ deleting ? '删除中…' : '删除这条笔记' }}
        </button>
      </view>



      <view v-if="emojiOpen" class="editor-emoji" :style="{ bottom: toolbarTopInset }">
        <NoteEmojiPanel @pick="onEmojiPick" @close="emojiOpen = false" />
      </view>

      <NoteCalendar
        v-model:show="dateTimeOpen"
        :selected-day="dateValue"
        :selected-time="timeValue"
        @select="updateCreatedDate"
        @time="updateCreatedTime"
        @confirm="confirmDateTime"
      />

      <view class="editor-toolbar" :style="{ bottom: toolbarBottom, '--note-toolbar-inset': toolbarInset }" role="toolbar" aria-label="笔记编辑工具">
        <view class="editor-toolbar__group">
          <button class="editor-tool" aria-label="添加图片" @mousedown.prevent @tap="addImages">
            <NoteIcon name="image" size="44rpx" />
          </button>
          <button
            class="editor-tool"
            :class="{ 'editor-tool--active': emojiOpen }"
            :aria-pressed="emojiOpen"
            aria-label="表情"
            @mousedown.prevent
            @tap="toggleEmoji"
          >
            <NoteIcon name="emoji" size="44rpx" />
          </button>
        </view>
        <view class="editor-toolbar__divider" aria-hidden="true" />
        <view class="editor-toolbar__group">
          <button
            class="editor-tool"
            :class="{ 'editor-tool--active': Boolean(formats.bold) }"
            :aria-pressed="Boolean(formats.bold)"
            aria-label="加粗"
            @mousedown.prevent
            @tap="toggleBold"
          >
            <NoteIcon name="bold" size="40rpx" />
          </button>
          <button
            class="editor-tool"
            :class="{ 'editor-tool--active': tagOpen || tags.length > 0 }"
            aria-label="整理标签"
            :aria-pressed="tagOpen"
            @mousedown.prevent
            @tap="hideKeyboard(); emojiOpen = false; tagOpen = true"
          >
            <NoteIcon name="tag" size="40rpx" />
          </button>
        </view>
        <button class="editor-tool" aria-label="常用短语" @mousedown.prevent @tap="hideKeyboard(); emojiOpen = false; quickOpen = true"><NoteIcon name="quick" size="40rpx" /></button>
        <button v-if="aiAvailable && !isEdit" class="editor-tool" aria-label="AI 整理"
          :disabled="attachments.length > 0 || saving" @mousedown.prevent @tap="openAi">
          <NoteIcon name="sparkles" size="40rpx" />
        </button>
        <view class="editor-toolbar__spacer" />

        <button
          v-if="keyboardOpen"
          class="editor-tool"
          aria-label="收起键盘"
          @mousedown.prevent
          @tap="hideKeyboard"
        >
          <NoteIcon name="keyboard" size="44rpx" />
        </button>
      </view>


      <NoteAssistant v-if="aiAvailable && !isEdit" v-model:show="aiOpen" action="split"
        :day="dayKey(createdAt)" :default-time="formatTime(createdAt)" :seed="plainText"
        :saving="saving" :save-error="aiError" @save="saveAi" />

      <!-- #ifdef H5 -->
      <NoteCamera v-if="cameraOpen" @close="cameraOpen = false" @select="useCameraPhoto" />
      <!-- #endif -->
      <NoteActionSheet
        v-model:show="imageSourceOpen"
        title="选择图片来源"
        :items="[
          { value: 'camera', label: '拍照', icon: 'camera' },
          { value: 'album', label: '从手机相册选择', icon: 'image' }
        ]"
        @select="selectImageSource"
      />
      <NoteActionSheet
        :show="confirmOpen && confirmAction === 'delete'"
        title="删除笔记？"
        description="记录将移入这台设备的回收站，可在设置中恢复。"
        :items="[{ value: 'confirm', label: '删除这条笔记', icon: 'trash', danger: true }]"
        @update:show="confirmOpen = $event"
        @select="confirmEditorAction"
      />

      <NoteActionSheet
        :show="confirmOpen && confirmAction === 'discard'"
        title="退出编辑？"
        :description="attachments.some(item => !original?.images.includes(item.objectPath)) ? '草稿只保存文字和标签，新添加的图片不会保留。' : '可以保留草稿，下次继续编辑。'"
        cancel-text="继续编辑"
        :items="[
          ...(plainText.trim() || tags.length ? [{ value: 'draft', label: '保留草稿并退出', icon: 'journal' as const }] : []),
          { value: 'confirm', label: '放弃修改', icon: 'trash', danger: true }
        ]"
        @update:show="confirmOpen = $event"
        @select="$event === 'draft' ? keepDraftAndExit() : confirmEditorAction()"
      />

      <NoteRecordTemplate v-model:show="templateOpen" :template="activeTemplate" @insert="insertTemplate" />
      <NoteSheet v-model:show="quickOpen" title="常用短语" label="选择或编辑常用短语">
        <view class="editor-sheet">
          <text class="editor-sheet__description">点击插入，内容可继续修改。</text>
          <view class="editor-phrase-list">
            <view v-for="phrase in quickPhrases" :key="phrase" class="editor-phrase-row">
              <button class="editor-phrase-insert" @tap="insertPhrase(phrase)">{{ phrase }}</button>
              <button class="editor-tool" :aria-label="`移除短语 ${phrase}`" @tap="removePhrase(phrase)"><NoteIcon name="close" size="24rpx" /></button>
            </view>
          </view>
          <view class="editor-tag-entry">
            <wd-input v-model="phraseInput" aria-label="新增常用短语" placeholder="添加常用短语…" :maxlength="30" clearable confirm-type="done" @confirm="addPhrase" />
            <wd-button :disabled="!phraseInput.trim() || quickPhrases.length >= 8" @click="addPhrase">添加</wd-button>
          </view>
        </view>
      </NoteSheet>

      <NoteSheet v-model:show="tagOpen" title="标签" label="为这条笔记添加或移除标签">
        <view class="editor-sheet">
          <text class="editor-sheet__description">用关键词整理记录，以后更容易查找。</text>
          <view class="editor-tag-entry">
            <wd-input
              v-model="tagInput"
              placeholder="输入标签名称…"
              :maxlength="MAX_TAG_LENGTH"
              clearable
              confirm-type="done"
              aria-label="标签名称"
              autocomplete="off"
              @confirm="addTag"
            >
            </wd-input>
            <wd-button type="primary" :disabled="!tagInput.trim()" @click="addTag">添加</wd-button>
          </view>

          <view v-if="suggestedTags.length" class="editor-suggestions">
            <text class="editor-suggestions__title">常用标签</text>
            <view class="editor-suggestions__list">
              <button
                v-for="tag in suggestedTags"
                :key="tag"
                class="editor-suggestion"
                :aria-label="`添加常用标签 ${tag}`"
                @tap="addSuggestedTag(tag)"
              >
                <NoteIcon name="add" size="28rpx" />
                {{ tag }}
              </button>
            </view>
          </view>

          <text v-if="tags.length" class="editor-suggestions__title editor-selected-title">已选标签 · {{ tags.length }}/{{ MAX_TAGS }}</text>
          <view v-if="tags.length" class="editor-tags editor-tags--panel" aria-label="已添加的标签">
            <NoteTag v-for="tag in tags" :key="tag" :label="tag" removable @remove="removeTag(tag)" />
          </view>
        </view>
        <template #footer>
          <button class="note-btn note-btn--primary editor-sheet__done" @tap="tagOpen = false">完成</button>
        </template>
      </NoteSheet>
    </view>
  </wd-config-provider>
</template>

<style scoped lang="scss">
.editor-draft-status {
  flex: 1;
  color: var(--note-text-2);
  font-size: var(--note-font-caption);
  text-align: left;
}
.editor-draft-restored {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  color: var(--note-text-2);
  font-size: var(--note-font-footnote);
}
.editor-draft-restored button {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: inherit;
}
.editor-draft-restored button::after {
  border: 0;
}
.editor-quick-start {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--note-space-sm);
  margin: 16rpx 0;
}
.editor-quick-start__button {
  box-sizing: border-box;
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--note-space-xs);
  min-width: 48px;
  max-width: 100%;
  min-height: 56px;
  margin: 0;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--note-radius-md);
  background: var(--note-fill-2);
  color: var(--note-accent-text);
  font-size: var(--note-font-subhead);
  font-weight: 500;
  line-height: 1.35;
}
.editor-quick-start__label {
  min-width: 0;
  max-width: 100%;
  color: var(--note-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.editor-quick-start__button::after, .editor-phrase-insert::after {
  border: 0;
}
.editor-quick-start__button:active {
  background: var(--note-accent-soft);
}
.editor-quick-start__button:disabled {
  opacity: 0.55;
}
.editor-phrase-list {
  margin: 20rpx 0;
}
.editor-phrase-row {
  display: flex;
  align-items: center;
  border-bottom: 1rpx solid var(--note-separator);
}
.editor-phrase-insert {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  min-height: 48px;
  padding: 16rpx 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: var(--note-text);
  text-align: left;
  font-size: var(--note-font-body);
  line-height: 1.4;
}
.editor-phrase-insert:active {
  color: var(--note-accent-text);
}

.editor-page {
  padding-bottom: calc(80px + var(--note-inset-bottom));
  background: var(--note-surface);
}

/* #ifdef H5 */
// Keep the editor out of document scrolling when ArkWeb returns from the photo picker.
.editor-page {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding-bottom: var(--editor-toolbar-top-inset);
}
/* #endif */

/* #ifdef HARMONY_SHELL */
:global(html:has(.editor-page)) {
  overflow: hidden;
  overscroll-behavior: none;
}

.editor-page {
  top: var(--editor-viewport-top, 0px);
  left: var(--editor-viewport-left, 0px);
  right: auto;
  bottom: auto;
  width: var(--editor-viewport-width, 100%);
  height: var(--editor-viewport-height, 100%);
  max-height: 100dvh;
  box-sizing: border-box;
  contain: paint;
  touch-action: pan-y;
}

// The editor already follows the visible viewport, including the keyboard.
.editor-page :deep(.note-sheet) {
  top: 0;
  bottom: 0;
}
/* #endif */

.editor-date-title {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  max-width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  color: var(--note-accent-text);
  background: transparent;
  font-size: var(--note-font-subhead);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.editor-date-title__pill {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 32px;
  padding: 2px 10px;
  border-radius: var(--note-radius-lg);
  background: var(--note-accent-soft);
  line-height: 1.35;
  transition: background-color var(--note-duration-fast) var(--note-ease);
}

.editor-date-title__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.editor-date-title__chevron { transform: rotate(90deg); }
.editor-date-title:active .editor-date-title__pill { background: var(--note-fill); }
.editor-date-title::after { border: 0; }

.editor-nav-btn {
  height: 88rpx;
  min-height: 44px;
  margin: 0;
  padding: 0 20rpx;
  color: var(--note-accent-text);
  font-size: var(--note-font-body);
  font-weight: 500;
}

.editor-nav-btn--save {
  display: flex; align-items: center; justify-content: center;
  border: 0; background: transparent; line-height: 1.4; font-weight: 700;
}
.editor-nav-btn--save:active:not([disabled]) { opacity: .6; }
.editor-nav-btn--save::after {
  border: 0;
}
.editor-nav-btn--save[disabled] {
  color: var(--note-text-3);
  background: transparent;
}

:deep(.editor-nav-btn .wd-button__content) {
  min-height: 44px;
}

.editor-body {
  padding: calc(var(--note-nav-height) + var(--note-space-md)) var(--note-content-inset) 0;

  /* #ifdef H5 */
  flex: 1;
  min-height: 0;
  padding-bottom: var(--note-space-lg);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-padding-top: var(--note-nav-height);
  touch-action: pan-y;
  touch-action: pan-y pinch-zoom;
  /* #endif */
}


.editor-paper {
  margin-top: 0;
  padding: var(--note-space-md) 0 var(--note-space-md);
  border-radius: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.editor-richtext {
  --editor-min-height: clamp(160px, 26vh, 260px);
}

.editor-richtext--empty {
  --editor-min-height: clamp(184px, calc(26vh - 16px), 244px);
  height: var(--editor-min-height);
}

.editor-richtext,
.editor-richtext :deep(.ql-editor) {
  width: 100%;
  min-height: var(--editor-min-height);
  color: var(--note-text);
  font-size: var(--note-font-input);
  line-height: 1.6;
}

.editor-richtext :deep(.ql-editor) {
  padding: 0;
  overflow-wrap: anywhere;
}

.editor-richtext :deep(.ql-editor.ql-blank::before) {
  inset-inline: 0;
  color: var(--note-text-3);
  font-style: normal;
}

.editor-richtext :deep(.ql-editor blockquote) {
  margin: 8rpx 0;
  padding-left: 20rpx;
  border-left: 6rpx solid var(--note-separator-strong);
}

.editor-richtext :deep(.ql-editor ul),
.editor-richtext :deep(.ql-editor ol) {
  padding-left: 44rpx;
}

.editor-input-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4rpx;
}

.editor-input-actions .editor-tool {
  color: var(--note-accent-text);
}

.editor-count {
  margin-left: 12rpx;
  text-align: right;
  color: var(--note-text-3);
  font-size: var(--note-font-caption);
  font-variant-numeric: tabular-nums;
}

.editor-count--limit {
  color: var(--note-warning);
}

.editor-media {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--note-space-md);
  margin-top: var(--note-space-md);
}

.editor-media__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--note-space-sm);
}

.editor-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 24rpx;
}

.editor-tags--panel {
  margin: 8rpx 0 16rpx;
}

.editor-tag-entry {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-top: 22rpx;
}

.editor-tag-entry :deep(.wd-input) {
  flex: 1;
  min-width: 0;
  min-height: 48px;
  padding: 0 20rpx;
  border-radius: var(--note-radius-md);
  background: var(--note-fill-2);
}

.editor-tag-entry :deep(.wd-button) {
  min-height: 48px;
  padding: 0 28rpx;
  border-radius: var(--note-radius-md);
}

.editor-media__item {
  position: relative;
}

.editor-media__preview {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 1;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--note-radius-md);
  overflow: hidden;
  background: var(--note-fill-2);
}

.editor-media__img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.editor-media__mask {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
  background: rgba(0, 0, 0, 0.45);
  color: #ffffff;
  font-size: var(--note-font-caption);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.editor-media__mask--error {
  background: var(--note-danger-soft);
  color: var(--note-danger);
}

.editor-media__remove {
  box-sizing: border-box;
  position: absolute;
  top: 0;
  right: 0;
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  width: 44px;
  height: 44px;
  margin: 0;
  padding: var(--note-space-xs);
  border: 0;
  border-radius: var(--note-radius-md);
  background: transparent;
  color: var(--note-text);
}

.editor-media__remove-icon {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--note-separator);
  border-radius: 50%;
  background: var(--note-material-thick);
}

.editor-media__remove:active .editor-media__remove-icon {
  background: var(--note-surface);
}

.editor-media__add {
  justify-self: start;
  min-height: 44px;
  gap: var(--note-space-sm);
  padding-inline: var(--note-space-md);
  font-size: var(--note-font-subhead);
}

.editor-media__add-icon {
  color: var(--note-accent-text);
}

.editor-delete {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12rpx;
  width: 100%;
  min-height: var(--note-control-height);
  margin-top: 32rpx;
  padding: 0 24rpx;
  border: 0;
  border-radius: var(--note-radius-md);
  color: var(--note-danger);
  background: transparent;
  font-size: var(--note-font-subhead);
  font-weight: 600;
  transition:
    background-color var(--note-duration-fast) var(--note-ease),
    opacity var(--note-duration-fast) var(--note-ease);
}

.editor-delete::after {
  border: 0;
}

.editor-delete:active {
  background: var(--note-danger-soft);
}

.editor-delete:disabled {
  opacity: 0.45;
}

.editor-toolbar {
  position: fixed;
  left: var(--note-inset-left);
  right: var(--note-inset-right);
  z-index: 35;
  display: flex;
  align-items: center;
  gap: 8rpx;
  height: calc(50px + var(--note-toolbar-inset, 0px));
  padding: 0 16rpx var(--note-toolbar-inset, 0px);
  overflow-x: auto;
  scrollbar-width: none;
  background: var(--note-material-thick);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  border-top: 1rpx solid var(--note-separator);
}

.editor-toolbar::-webkit-scrollbar {
  display: none;
}

.editor-toolbar__group {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4rpx;
}

.editor-toolbar__divider {
  width: 1rpx;
  height: 44rpx;
  margin: 0 8rpx;
  background: var(--note-separator);
}

.editor-toolbar__spacer {
  flex: 1;
}

.editor-tool {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 80rpx;
  height: 80rpx;
  min-width: 44px;
  min-height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--note-radius-sm);
  background: transparent;
  color: var(--note-text-2);
  transition:
    background-color var(--note-duration-fast) var(--note-ease),
    color var(--note-duration-fast) var(--note-ease);
}

.editor-tool:active {
  background: var(--note-fill);
}

.editor-tool::after,
.editor-media__add::after {
  border: 0;
}

.editor-tool--active {
  color: var(--note-accent-text);
  background: var(--note-accent-soft);
}

.editor-sheet {
  padding-block: var(--note-space-sm) var(--note-space-xl);
}

.editor-sheet__description {
  display: block;
  color: var(--note-text-2);
  font-size: var(--note-font-footnote);
  line-height: 1.55;
}

.editor-sheet__done {
  flex: 1;
  width: 100%;
}

.editor-suggestions {
  margin-top: 28rpx;
}

.editor-suggestions__title {
  display: block;
  margin-bottom: 12rpx;
  color: var(--note-text-2);
  font-size: var(--note-font-caption);
  font-weight: 600;
}

.editor-selected-title {
  margin-top: 20rpx;
  margin-bottom: 6rpx;
  font-size: var(--note-font-footnote);
}

.editor-suggestions__list {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.editor-suggestion {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  min-height: 44px;
  margin: 0;
  padding: 0 16px;
  border: 1rpx solid var(--note-separator);
  border-radius: 12px;
  color: var(--note-text-2);
  background: var(--note-fill-2);
  font-size: var(--note-font-subhead);
  line-height: 1.3;
  transition: color var(--note-duration-fast) var(--note-ease), background-color var(--note-duration-fast) var(--note-ease);
}
.editor-suggestion::after { border: 0; }
.editor-suggestion:active { color: var(--note-accent-text); background: var(--note-accent-soft); }

.editor-page--emoji {
  --emoji-height: min(320px, 48vh, calc(100vh - var(--note-nav-height) - var(--editor-toolbar-top-inset) - 48px));
  /* #ifdef H5 */
  @supports (height: 100dvh) {
    --emoji-height: min(320px, 48dvh, calc(100dvh - var(--note-nav-height) - var(--editor-toolbar-top-inset) - 48px));
  }
  /* #endif */
  padding-bottom: calc(var(--editor-toolbar-top-inset) + var(--emoji-height));
}

.editor-emoji {
  position: fixed;
  left: var(--note-inset-left);
  right: var(--note-inset-right);
  z-index: 36;
  height: var(--emoji-height);
  overflow: hidden;
  animation: editor-emoji-in var(--note-duration) var(--note-ease);
}

@keyframes editor-emoji-in {
  from {
    transform: translateY(24rpx);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}
</style>
