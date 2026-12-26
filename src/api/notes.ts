import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { createRecordId as uuid } from '@/vendor/mobile-pro/record-id'
import { NOTE_PAGE_SIZE } from './types'
import { getStorageMode } from '@/utils/storageMode'
import { reactive } from 'vue'
import type { Note, NoteDraft } from './types'
import { useAuthStore } from '@/stores/auth'
import { htmlToPlainText } from '@/utils/richText'
import { dayKey } from '@/utils/format'
import { request, restPath, buildQuery, getUserFacingErrorMessage } from './supabase'
import { removeLocalNoteImages } from './localNoteImages'
import { getAllLocalNotes } from './localNotes'
import { uploadNoteImage, removeNoteImages } from './noteImages'
import * as remote from './remoteNotes'

export type { NoteListResult } from './remoteNotes'
export { listNotesForImport, listCloudBackupPage } from './remoteNotes'

interface Change { conflict?: boolean; note: Note; kind: 'save' | 'delete'; base: string; revision: string }
interface Archive { note: Note; at: string; kind: 'deleted' | 'revision' }
interface Snapshot { media?: Record<string, string>; rows: Note[]; changes: Change[]; archive: Archive[] }
export const syncState = reactive({ online: true, busy: false, pending: 0, error: '', revision: 0 })
let syncing: Promise<void> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null

function owner() {
  const id = useAuthStore().user?.id
  if (!id) throw new UserFacingError('请登录后查看记录')
  return id
}
function key(id: string) { return 'note-cloud-cache:' + id }
function isStoredNote(value: unknown, id: string): value is Note {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<Note>
  return typeof row.id === 'string' && row.userId === id &&
    typeof row.content === 'string' && typeof row.mood === 'string' &&
    typeof row.createdAt === 'string' && typeof row.updatedAt === 'string' &&
    Array.isArray(row.images) && row.images.every(path => typeof path === 'string') &&
    Array.isArray(row.tags) && row.tags.every(tag => typeof tag === 'string')
}
function read(id: string): Snapshot {
  const value = uni.getStorageSync(key(id))
  if (!value) return { rows: [], changes: [], archive: [] }
  let data: unknown
  try { data = typeof value === 'string' ? JSON.parse(value) : value }
  catch { throw new UserFacingError('本机记录读取失败，请保留应用数据后重试') }
  if (!data || typeof data !== 'object' || !('rows' in data) || !('changes' in data) || !('archive' in data)) throw new UserFacingError('本机记录格式异常，请保留应用数据')
  if (!Array.isArray(data.rows) || !Array.isArray(data.changes) || !Array.isArray(data.archive)) throw new UserFacingError('本机记录读取失败，请保留应用数据后重试')
  const notesValid = data.rows.every(row => isStoredNote(row, id))
  const changesValid = data.changes.every((item: unknown) => {
    if (!item || typeof item !== 'object') return false
    const change = item as Partial<Change>
    return isStoredNote(change.note, id) && ['save', 'delete'].includes(change.kind || '') &&
      typeof change.base === 'string' && typeof change.revision === 'string'
  })
  const archiveValid = data.archive.every((item: unknown) => {
    if (!item || typeof item !== 'object') return false
    const entry = item as Partial<Archive>
    return isStoredNote(entry.note, id) && ['deleted', 'revision'].includes(entry.kind || '') && typeof entry.at === 'string'
  })
  if (!notesValid || !changesValid || !archiveValid) throw new UserFacingError('本机记录格式异常，请保留应用数据')
  return data as Snapshot
}
function write(id: string, data: Snapshot) {
  try { uni.setStorageSync(key(id), data) }
  catch { throw new UserFacingError('本机空间不足，记录尚未保存，请清理空间后重试') }
  if (useAuthStore().user?.id === id) syncState.pending = data.changes.length
  syncState.revision++
}
function merge(id: string, notes: Note[]) {
  const data = read(id)
  const pending = new Set(data.changes.map(row => row.note.id))
  const map = new Map(data.rows.map(row => [row.id, row]))
  for (const note of notes) if (!pending.has(note.id)) map.set(note.id, note)
  data.rows = [...map.values()]
  write(id, data)
}
export function archiveLocal(note: Note, kind: Archive['kind']) {
  const data = read('local-device')
  remember(data, note, kind)
  write('local-device', data)
}
export function pendingNotes(id = owner()) { return read(id).changes }
export function keepConflictAsCopy(revision: string) {
  const id = owner(), data = read(id)
  const item = data.changes.find(row => row.revision === revision)
  if (!item || item.kind !== 'save') return
  const oldId = item.note.id
  item.note = { ...item.note, id: uuid() }
  item.base = ''
  delete item.conflict
  item.revision = uuid()
  data.rows = data.rows.filter(row => row.id !== oldId)
  data.rows.push(item.note)
  write(id, data)
}
export function cachedNotes(id = owner()) { return read(id).rows }
export function noteArchive(id = owner()) { syncState.revision; return read(id).archive }
export function forgetArchive(at: string, id = owner()) {
  const data = read(id)
  data.archive = data.archive.filter(item => item.at !== at)
  write(id, data)
}
function remember(data: Snapshot, note: Note, kind: Archive['kind']) {
  data.archive.unshift({ note, kind, at: new Date().toISOString() + ':' + uuid() })
}

function sameDraft(local: Note, cloud: Note, media?: Snapshot['media']) {
  return cloud.content === local.content && cloud.mood === local.mood &&
    (cloud.createdAt === local.createdAt || Date.parse(cloud.createdAt) === Date.parse(local.createdAt)) &&
    JSON.stringify(cloud.tags) === JSON.stringify(local.tags) &&
    JSON.stringify(cloud.images) === JSON.stringify(local.images.map(path =>
      path.startsWith('note-local-image://') ? media?.[path] || path : path))
}

function markConflict(id: string, change: Change) {
  const snapshot = read(id)
  const pending = snapshot.changes.find(item => item.revision === change.revision)
  if (!pending) return
  pending.conflict = true
  write(id, snapshot)
  syncState.error = '另一台设备已修改这条记录，请在同步中心处理'
}

async function readChange(token: string, id: string, noteId: string) {
  const note = await remote.getCloudNote(token, id, noteId)
  if (note !== undefined && (!isStoredNote(note, id) || note.id !== noteId || !note.updatedAt)) {
    throw new UserFacingError('无法核对云端记录，待同步记录已保留')
  }
  return note
}

export async function syncNotes(token: string, id = owner()): Promise<void> {
  if (syncing) return syncing
  syncing = (async () => {
    syncState.busy = true
    syncState.error = ''
    try {
      if (!syncState.online) return
      const auth = useAuthStore()
      if (!await auth.ensureValidSession(false)) throw new UserFacingError('请重新登录后继续同步，待同步记录已保留')
      await auth.requireCloudAccess()
      token = auth.token
      while (syncState.online && owner() === id && getStorageMode() === 'cloud') {
        const change = read(id).changes[0]
        if (!change) break
        const current = await readChange(token, id, change.note.id)
        const same = current && sameDraft(change.note, current, read(id).media)
        if ((!current && change.base && change.kind === 'save') || (current && current.updatedAt !== change.base && !same)) {
          markConflict(id, change)
          break
        }
        if (change.kind === 'delete') {
          if (current) {
            const result = await request<unknown[]>(restPath('notes', buildQuery({
              id: 'eq.' + current.id, user_id: 'eq.' + id, updated_at: 'eq.' + current.updatedAt
            })), { method: 'DELETE', token, headers: { Prefer: 'return=representation' } })
            if (!result.length) throw new UserFacingError('记录已在其他设备更新，请重新同步')
          }
        } else if (!same) {
          const images: string[] = []
          for (const path of change.note.images) {
            if (!path.startsWith('note-local-image://')) { images.push(path); continue }
            const snapshot = read(id)
            let uploaded = snapshot.media?.[path]
            if (!uploaded) {
              uploaded = await uploadNoteImage(token, id, path)
              const latest = read(id)
              latest.media = { ...latest.media, [path]: uploaded, [uploaded]: path }
              write(id, latest)
            }
            images.push(uploaded)
          }
          const draft = { ...change.note, images }
          if (current) {
            // The server predicate prevents overwriting a concurrent edit after the read.
            const result = await request<unknown[]>(restPath('notes', buildQuery({
              id: 'eq.' + draft.id, user_id: 'eq.' + id, updated_at: 'eq.' + current.updatedAt
            })), { method: 'PATCH', token, body: { content: draft.content, images, tags: draft.tags, mood: draft.mood, created_at: draft.createdAt }, headers: { Prefer: 'return=representation' } })
            if (!result.length) throw new UserFacingError('记录已在其他设备更新，请重新同步')
          } else await remote.createNoteBatch(token, [draft])
        }
        const saved = await readChange(token, id, change.note.id)
        // Re-read after the network boundary so a new edit or another queued note survives.
        const data = read(id)
        // Inserts use ignore-duplicates. A successful response alone cannot confirm ownership or content.
        if (change.kind === 'save' && !saved) throw new UserFacingError('尚未确认云端保存结果，待同步记录已保留')
        if (saved && (change.kind === 'delete' || !sameDraft(change.note, saved, data.media))) {
          markConflict(id, change)
          break
        }
        const latest = data.changes.find(row => row.note.id === change.note.id)
        if (latest?.revision === change.revision) {
          data.changes = data.changes.filter(row => row.note.id !== change.note.id)
          if (saved) data.rows = data.rows.map(row => row.id === saved.id ? saved : row)
        } else if (latest) latest.base = saved?.updatedAt || ''
        write(id, data)
      }
    } catch (error) {
      if (useAuthStore().user?.id === id) syncState.error = getUserFacingErrorMessage(error, '同步未完成，请稍后重试')
    } finally {
      syncState.busy = false
      if (retryTimer) clearTimeout(retryTimer)
      const pending = read(id).changes
      if (syncState.online && pending.length && !pending.some(item => item.conflict)) {
        retryTimer = setTimeout(() => {
          if (useAuthStore().user?.id === id && getStorageMode() === 'cloud') void syncNotes(useAuthStore().token, id)
        }, 15000)
      }
    }
  })().finally(() => { syncing = null })
  return syncing
}
async function queue(draft: NoteDraft, id: string, noteId: string, kind: Change['kind']) {
  const data = read(id)
  const previous = data.rows.find(row => row.id === noteId)
  const pending = data.changes.find(row => row.note.id === noteId)
  if (previous) remember(data, previous, kind === 'delete' ? 'deleted' : 'revision')
  const note: Note = {
    ...draft, id: noteId, userId: id, contentText: htmlToPlainText(draft.content),
    createdAt: draft.createdAt || previous?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString()
  }
  data.rows = data.rows.filter(row => row.id !== noteId)
  if (kind !== 'delete') data.rows.unshift(note)
  data.changes = data.changes.filter(row => row.note.id !== noteId)
  data.changes.push({ note, kind, base: pending?.base ?? previous?.updatedAt ?? '', revision: uuid() })
  write(id, data)
  return note
}
export async function createNote(token: string, draft: NoteDraft) {
  const id = owner()
  const note = await queue(draft, id, uuid(), 'save')
  void syncNotes(token, id)
  return note
}
export async function updateNote(token: string, id: string, noteId: string, draft: NoteDraft) {
  const note = await queue(draft, id, noteId, 'save')
  void syncNotes(token, id)
  return note
}
export async function deleteNote(token: string, id: string, noteId: string) {
  const note = cachedNotes(id).find(row => row.id === noteId)
  if (!note) throw new UserFacingError('请刷新后再删除这条记录')
  await queue(note, id, noteId, 'delete')
  void syncNotes(token, id)
}
export async function restoreArchived(at: string, token: string, id = owner()) {
  const item = noteArchive(id).find(row => row.at === at)
  if (!item) throw new UserFacingError('记录不存在')
  await queue(item.note, id, item.kind === 'revision' ? uuid() : item.note.id, 'save')
  forgetArchive(at, id)
  void syncNotes(token, id)
}
export async function discardPending(revision: string, token: string) {
  const id = owner()
  const data = read(id)
  const entry = data.changes.find(row => row.revision === revision)
  if (!entry) return
  const remoteNote = await readChange(token, id, entry.note.id)
  const latest = read(id)
  if (!latest.changes.some(row => row.revision === revision)) return
  latest.changes = latest.changes.filter(row => row.revision !== revision)
  latest.rows = latest.rows.filter(row => row.id !== entry.note.id)
  if (remoteNote) latest.rows.push(remoteNote)
  write(id, latest)
  syncState.error = ''
}
export function cachedMedia(id: string) { return read(id).media || {} }
export function rememberMedia(id: string, path: string, localPath: string) {
  const data = read(id)
  data.media = { ...data.media, [path]: localPath }
  write(id, data)
}
export async function getCloudNote(token: string, id: string, noteId: string) {
  if (!syncState.online) return cachedNotes(id).find(row => row.id === noteId)
  const note = await remote.getCloudNote(token, id, noteId)
  if (note) merge(id, [note])
  return note
}
function matches(row: Note, options: { before?: string; keyword?: string; tag?: string; from?: string; to?: string }) {
  const day = dayKey(row.createdAt)
  return (!options.before || row.createdAt < options.before) &&
    (!options.keyword || (row.contentText || '').toLocaleLowerCase().includes(options.keyword.toLocaleLowerCase())) &&
    (!options.tag || row.tags.includes(options.tag)) &&
    (!options.from || day >= options.from) && (!options.to || day <= options.to)
}
export async function listNotes(token: string, id: string, options: {before?: string; offset?: number; keyword?: string; tag?: string; from?: string; to?: string} = {}) {
  if (syncState.online) {
    await syncNotes(token, id)
    const result = await remote.listNotes(token, id, options)
    if (!result.hasMore && !options.offset && !options.before && !options.keyword && !options.tag && !options.from && !options.to) {
      const snapshot = read(id)
      const pending = new Set(snapshot.changes.map(item => item.note.id))
      snapshot.rows = snapshot.rows.filter(row => pending.has(row.id))
      write(id, snapshot)
    }
    merge(id, result.notes)
    const pending = read(id).changes.filter(row => row.kind === 'save').map(row => row.note)
    const deleted = new Set(read(id).changes.filter(row => row.kind === 'delete').map(row => row.note.id))
    const rows = [...new Map([...result.notes, ...pending].map(row => [row.id, row])).values()].filter(row => !deleted.has(row.id))
    return { ...result, notes: rows.filter(row => matches(row, options)).sort((a,b) => b.createdAt.localeCompare(a.createdAt)) }
  }
  const rows = cachedNotes(id).filter(row => matches(row, options)).sort((a,b) => b.createdAt.localeCompare(a.createdAt))
  const offset = options.offset || 0
  return { notes: rows.slice(offset, offset + NOTE_PAGE_SIZE), hasMore: rows.length > offset + NOTE_PAGE_SIZE }
}
export async function listNotesByDay(token: string, id: string, day: string) {
  if (syncState.online) {
    await syncNotes(token, id)
    const rows = await remote.listNotesByDay(token, id, day)
    const snapshot = read(id)
    const changed = new Set(snapshot.changes.map(item => item.note.id))
    snapshot.rows = snapshot.rows.filter(row => dayKey(row.createdAt) !== day || changed.has(row.id))
    write(id, snapshot)
    merge(id, rows)
    const data = read(id)
    const pending = new Set(data.changes.map(item => item.note.id))
    return [...rows.filter(row => !pending.has(row.id)), ...data.rows.filter(row => pending.has(row.id) && dayKey(row.createdAt) === day)].sort((a,b) => b.createdAt.localeCompare(a.createdAt))
  }
  return cachedNotes(id).filter(row => dayKey(row.createdAt) === day)
}
export async function listDayCounts(token: string, id: string, range: { from: string; to: string }) {
  if (syncState.online) return remote.listDayCounts(token,id,range)
  const result: Record<string,number> = {}
  for (const note of cachedNotes(id)) if (note.createdAt >= range.from && note.createdAt < range.to) {
    const day = dayKey(note.createdAt); result[day] = (result[day] || 0) + 1
  }
  return result
}
export const createNoteBatch = remote.createNoteBatch

/** Purge only archived snapshots, retaining attachments referenced by live notes or other versions. */
export async function purgeArchive(archiveIds: string[], token: string, id: string) {
  const cloud = id !== 'local-device'
  if (cloud) {
    if (owner() !== id || !syncState.online) throw new UserFacingError('请联网后彻底删除，以便同步清理云端附件')
    await syncNotes(token, id)
    token = useAuthStore().token
  }
  const snapshot = read(id)
  const selected = snapshot.archive.filter(item => archiveIds.includes(item.at))
  const noteIds = new Set(selected.filter(item => item.kind === 'deleted').map(item => item.note.id))
  if (snapshot.changes.some(change => noteIds.has(change.note.id))) throw new UserFacingError('记录仍在同步中，请先处理同步状态后重试')
  const removed = snapshot.archive.filter(item => archiveIds.includes(item.at) || noteIds.has(item.note.id))
  const remaining = snapshot.archive.filter(item => !removed.includes(item))
  const live = cloud ? [...snapshot.rows] : getAllLocalNotes()
  if (cloud) {
    const imageScanPageSize = 200
    let after = ''
    for (;;) {
      const page = await remote.listCloudBackupPage(token, id, after, imageScanPageSize)
      if (!page.length) break
      const next = page[page.length - 1]?.id
      if (!next || next <= after) throw new UserFacingError('无法完整核对云端图片，请重试')
      live.push(...page)
      after = next
    }
  }
  const retained = new Set([...live, ...remaining.map(item => item.note), ...snapshot.changes.map(item => item.note)].flatMap(note => note.images))
  const media = snapshot.media || {}
  for (const path of [...retained]) if (media[path]) retained.add(media[path]!)
  const paths = [...new Set(removed.flatMap(item => item.note.images))]
  for (const path of [...paths]) if (media[path] && !paths.includes(media[path]!)) paths.push(media[path]!)
  const unused = paths.filter(path => !retained.has(path))
  if (cloud) {
    if (owner() !== id || getStorageMode() !== 'cloud') throw new UserFacingError('存储模式或账号已变化，请重新打开回收站')
    await removeNoteImages(token, unused.filter(path => !path.startsWith('note-local-image://')))
  }
  await removeLocalNoteImages(unused.filter(path => !cloud || path.startsWith('note-local-image://')))
  // Re-read after network work so newly created history and pending edits are preserved.
  const latest = read(id)
  latest.archive = latest.archive.filter(item => !removed.some(old => old.at === item.at))
  for (const path of unused) delete latest.media?.[path]
  write(id, latest)
}
