import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { NOTE_PAGE_SIZE as PAGE_SIZE } from './types'
import { archiveLocal } from './notes'
import type { Note, NoteDraft } from './types'
import type { NoteListResult } from './notes'
import { htmlToPlainText } from '@/utils/richText'
import { dayKey } from '@/utils/format'

const STORAGE_KEY = 'note-local-entries'

function readStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
}

function readRows(strict = false): Note[] {
  let value: unknown = uni.getStorageSync(STORAGE_KEY)
  const invalid = () => {
    if (strict) throw new UserFacingError('本机记录读取不完整')
    return []
  }
  if (value === '' || value == null) return []
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return invalid()
    }
  }
  if (!Array.isArray(value)) return invalid()
  const rows = value.filter((row): row is Note => {
    if (!row || typeof row !== 'object') return false
    const item = row as Partial<Note>
    return typeof item.id === 'string' && typeof item.content === 'string' && typeof item.createdAt === 'string'
  })
  if (strict && rows.length !== value.length) return invalid()
  return rows.map((row) => ({
    ...row,
    userId: 'local-device',
    contentText: typeof row.contentText === 'string' && row.contentText ? row.contentText : htmlToPlainText(row.content),
    mood: row.mood || 'calm',
    images: readStrings(row.images),
    tags: readStrings(row.tags),
    updatedAt: typeof row.updatedAt === 'string' && row.updatedAt ? row.updatedAt : row.createdAt
  }))
}

function writeRows(rows: Note[]) {
  try {
    uni.setStorageSync(STORAGE_KEY, rows)
  } catch (cause) {
    console.warn('[notes] local storage write failed', cause)
    throw new UserFacingError('本机存储空间不足，请清理设备空间后重试')
  }
}

function sortedRows(rows = readRows()) {
  return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
}

export function getAllLocalNotes(strict = false) {
  return sortedRows(readRows(strict))
}

/** Re-read after processing photos. Commit once and never replace a concurrent edit. */
export function appendLocalNotes(additions: Note[]) {
  const rows = readRows(true)
  const ids = new Set(rows.map(row => row.id))
  if (additions.some(row => ids.has(row.id))) throw new UserFacingError('本机记录已变化')
  if (additions.length) writeRows([...additions, ...rows])
}

export function saveLocalBackup(note: Note, previous?: Note): boolean {
  const rows = readRows()
  const current = rows.find(row => row.id === note.id)
  if (current ? !previous || current.updatedAt !== previous.updatedAt : Boolean(previous)) return false
  writeRows([{ ...note, userId: 'local-device', backupSourceUpdatedAt: note.updatedAt }, ...rows.filter(row => row.id !== note.id)])
  return true
}

export function listLocalNotes(options: { before?: string; offset?: number; keyword?: string; tag?: string; from?: string; to?: string } = {}): NoteListResult {
  const keyword = options.keyword?.trim().toLocaleLowerCase() || ''
  const rows = sortedRows().filter((note) => {
    if (options.tag && !note.tags.includes(options.tag)) return false
    const day = dayKey(note.createdAt)
    if (options.from && day < options.from || options.to && day > options.to) return false
    if (options.before && note.createdAt >= options.before) return false
    return !keyword || `${note.contentText ?? ''} ${note.content} ${note.tags.join(' ')}`.toLocaleLowerCase().includes(keyword)
  })
  const offset = options.offset || 0
  return { notes: rows.slice(offset, offset + PAGE_SIZE), hasMore: rows.length > offset + PAGE_SIZE }
}

export function listLocalNotesByDay(day: string): Note[] {
  return sortedRows().filter((note) => dayKey(note.createdAt) === day)
}

export function countLocalNotesByDay(range: { from: string; to: string }): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const note of readRows()) {
    if (note.createdAt < range.from || note.createdAt >= range.to) continue
    const key = dayKey(note.createdAt)
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

export function createLocalNote(draft: NoteDraft): Note {
  const now = draft.createdAt || new Date().toISOString()
  const note: Note = {
    id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
    userId: 'local-device',
    content: draft.content,
    contentText: htmlToPlainText(draft.content),
    mood: draft.mood || 'calm',
    images: [...draft.images],
    tags: [...draft.tags],
    createdAt: now,
    updatedAt: now
  }
  writeRows([note, ...readRows()])
  return note
}

export function updateLocalNote(id: string, draft: NoteDraft): Note {
  const rows = readRows()
  const index = rows.findIndex((note) => note.id === id)
  if (index < 0) throw new UserFacingError('笔记不存在，请刷新后重试')
  const previous = rows[index]!
  const note: Note = {
    ...previous,
    content: draft.content,
    contentText: htmlToPlainText(draft.content),
    mood: draft.mood || 'calm',
    images: [...draft.images],
    tags: [...draft.tags],
    createdAt: draft.createdAt || previous.createdAt,
    updatedAt: new Date().toISOString()
  }
  archiveLocal(previous, 'revision')
  rows[index] = note
  writeRows(rows)
  return note
}

export function deleteLocalNote(id: string) {
  const rows = readRows()
  const previous = rows.find(note => note.id === id)
  if (previous) archiveLocal(previous, 'deleted')
  writeRows(rows.filter((note) => note.id !== id))
}

export function restoreLocalNote(note: Note) {
  const rows = readRows()
  writeRows([{ ...note, updatedAt: new Date().toISOString() }, ...rows.filter(row => row.id !== note.id)])
}
