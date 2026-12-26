import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { readRecordPages } from '@/vendor/mobile-pro/record-pages'
import { NOTE_PAGE_SIZE as PAGE_SIZE } from './types'
import { buildQuery, keysToCamel, request, restPath } from './supabase'
import type { Note, NoteDraft } from './types'
import { dayKey, dayRange } from '@/utils/format'


export interface NoteListResult {
  notes: Note[]
  hasMore: boolean
}

/** Reconcile source records with actual cloud rows, including previously imported IDs. */
export async function listNotesForImport(token: string, userId: string, dates: string[], ids: string[]): Promise<Note[]> {
  const notes: Note[] = []
  const uniqueDates = [...new Set(dates)]
  const uniqueIds = [...new Set(ids)]
  const batchSize = 30
  for (let start = 0; start < Math.max(uniqueDates.length, uniqueIds.length); start += batchSize) {
    const dateBatch = uniqueDates.slice(start, start + batchSize)
    const idBatch = uniqueIds.slice(start, start + batchSize)
    const filters = [dateBatch.length ? `created_at.in.(${dateBatch.join(',')})` : '', idBatch.length ? `id.in.(${idBatch.join(',')})` : ''].filter(Boolean)
    const rows = await readRecordPages((offset, limit) => request(restPath('notes', buildQuery({
      select: '*', user_id: `eq.${userId}`, or: `(${filters.join(',')})`,
      order: 'id.asc', limit, offset
    })), { token }), '待导入笔记')
    notes.push(...keysToCamel<Note[]>(rows))
  }
  return [...new Map(notes.map(note => [note.id, note])).values()]
}

export async function listNotes(
  token: string,
  userId: string,
  options: { before?: string; offset?: number; keyword?: string; tag?: string; from?: string; to?: string } = {}
): Promise<NoteListResult> {
  const params: Record<string, string | number | boolean | undefined> = {
    select: '*',
    user_id: `eq.${userId}`,
    order: 'created_at.desc,id.desc',
    limit: PAGE_SIZE + 1,
    offset: options.offset
  }
  if (options.tag) params.tags = 'cs.{' + JSON.stringify(options.tag) + '}'
  const conditions = [options.from ? 'created_at.gte.' + dayRange(options.from).from : '', options.to ? 'created_at.lt.' + dayRange(options.to).to : ''].filter(Boolean)
  if (conditions.length) params.and = '(' + conditions.join(',') + ')'
  if (options.before) params.created_at = `lt.${options.before}`
  const keyword = options.keyword?.trim().replace(/[,()*%]/g, '')
  if (keyword) params.content_text = `ilike.*${keyword}*`

  const rows = await request<unknown[]>(restPath('notes', buildQuery(params)), { token })
  const notes = keysToCamel<Note[]>(rows)
  return { notes: notes.slice(0, PAGE_SIZE), hasMore: notes.length > PAGE_SIZE }
}

export async function createNote(token: string, draft: NoteDraft): Promise<Note> {
  const rows = await request<unknown[]>(restPath('notes'), {
    method: 'POST',
    token,
    body: { content: draft.content, mood: draft.mood, images: draft.images, tags: draft.tags, ...(draft.createdAt ? { created_at: draft.createdAt } : {}) },
    headers: { Prefer: 'return=representation' }
  })
  const note = keysToCamel<Note[]>(rows)[0]
  if (!note) throw new UserFacingError('保存失败，请稍后重试')
  return note
}

export async function createNoteBatch(token: string, drafts: Array<NoteDraft & { id: string }>): Promise<void> {
  // A retry keeps the same IDs. An uncertain network response cannot produce duplicates.
  await request(restPath('notes', buildQuery({ on_conflict: 'id' })), {
    method: 'POST',
    token,
    body: drafts.map(draft => ({
      id: draft.id, content: draft.content, mood: draft.mood,
      images: draft.images, tags: draft.tags, created_at: draft.createdAt
    })),
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }
  })
}

export async function getCloudNote(token: string, userId: string, id: string): Promise<Note | undefined> {
  const rows = await request<unknown[]>(restPath('notes', buildQuery({ select: '*', id: `eq.${id}`, user_id: `eq.${userId}`, limit: 1 })), { token })
  return keysToCamel<Note[]>(rows)[0]
}

export async function listCloudBackupPage(token: string, userId: string, after: string, limit: number): Promise<Note[]> {
  const rows = await request<unknown[]>(restPath('notes', buildQuery({
    select: 'id,content,content_text,mood,images,tags,created_at,updated_at',
    user_id: `eq.${userId}`, id: after ? `gt.${after}` : undefined, order: 'id.asc', limit
  })), { token })
  return keysToCamel<Note[]>(rows)
}

export async function updateNote(token: string, userId: string, id: string, draft: NoteDraft): Promise<Note> {
  const rows = await request<unknown[]>(restPath('notes', buildQuery({ id: `eq.${id}`, user_id: `eq.${userId}` })), {
    method: 'PATCH',
    token,
    body: { content: draft.content, mood: draft.mood, images: draft.images, tags: draft.tags, ...(draft.createdAt ? { created_at: draft.createdAt } : {}) },
    headers: { Prefer: 'return=representation' }
  })
  const note = keysToCamel<Note[]>(rows)[0]
  if (!note) throw new UserFacingError('保存失败，请稍后重试')
  return note
}

export async function deleteNote(token: string, userId: string, id: string): Promise<void> {
  const deleted = await request<Array<{ id: string }>>(restPath('notes', buildQuery({ id: `eq.${id}`, user_id: `eq.${userId}`, select: 'id' })), {
    method: 'DELETE',
    token,
    headers: { Prefer: 'return=representation' }
  })
  if (deleted.length !== 1) throw new UserFacingError('未能删除笔记，请核对云端授权或刷新后重试')
}

function notesInRange<T>(token: string, userId: string, range: { from: string; to: string }, select: string) {
  return readRecordPages<T>((offset, limit) => request(restPath('notes', buildQuery({
    select, user_id: `eq.${userId}`, order: 'created_at.desc,id.desc',
    and: `(created_at.gte.${range.from},created_at.lt.${range.to})`, limit, offset
  })), { token }), '笔记')
}

export async function listNotesByDay(token: string, userId: string, day: string): Promise<Note[]> {
  return keysToCamel<Note[]>(await notesInRange(token, userId, dayRange(day), '*'))
}

export async function listDayCounts(
  token: string,
  userId: string,
  range: { from: string; to: string }
): Promise<Record<string, number>> {
  const rows = await notesInRange<{ created_at: string }>(token, userId, range, 'id,created_at')
  const counts: Record<string, number> = {}
  for (const row of rows) {
    const key = dayKey(row.created_at)
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}
