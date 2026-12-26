import { MOODS } from '@/utils/moods'
import { dayKey, formatDateTime } from '@/utils/format'
import { isLocalStorageMode } from '@/utils/storageMode'
import { appendLocalNotes, getAllLocalNotes } from './localNotes'
import { removeLocalNoteImages } from './localNoteImages'
import { MAX_NOTE_IMAGE_BYTES, MAX_NOTE_IMAGES } from './noteImages'
import { readPhoto, saveBackup, storePhoto, type BackupFile } from './noteTransferFile'
import type { Note } from './types'

// .sgnote v1: consecutive original photo bytes, UTF-16LE JSON index, then
// four big-endian uint32s: "SGNT", version, index byte length, index CRC32.
// The index goes last so phones can write one photo at a time.
const MAGIC = 0x53474e54
const VERSION = 1
const MAX_INDEX = 32 * 1024 * 1024
type RecordData = Pick<Note, 'id' | 'createdAt' | 'updatedAt' | 'content' | 'tags' | 'mood' | 'backupSourceUpdatedAt'>
interface Photo { size: number; crc: number }
interface Entry extends RecordData { photos: Photo[]; omitted?: number }
type Report = (message: string) => void

export class TransferError extends Error {}

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})

function checksum(bytes: ArrayBuffer) {
  let crc = 0xffffffff
  const view = new Uint8Array(bytes)
  for (let i = 0; i < view.length; i++) crc = (crc >>> 8) ^ table[(crc ^ view[i]) & 255]
  return (crc ^ 0xffffffff) >>> 0
}

function photoType(bytes: ArrayBuffer) {
  const head = String.fromCharCode(...new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)))
  if (head.startsWith('\xff\xd8\xff')) return 'jpeg'
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (/^GIF8[79]a/.test(head)) return 'gif'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp'
  if (head.startsWith('BM')) return 'bmp'
  if (head.slice(4, 8) === 'ftyp') {
    const codec = head.slice(8, 12)
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(codec)) return 'heic'
    if (/^(avif|avis)$/.test(codec)) return 'avif'
  }
  return ''
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
}
function validPhoto(value: unknown): value is Photo {
  return object(value) && typeof value.size === 'number' && Number.isInteger(value.size)
    && value.size > 0 && value.size <= MAX_NOTE_IMAGE_BYTES
    && typeof value.crc === 'number' && Number.isInteger(value.crc) && value.crc >= 0 && value.crc <= 0xffffffff
}

// The editor stores inline formatting. External resources, executable markup
// and local file references from a received document must never be loaded.
function safeContent(content: string) {
  for (const match of content.matchAll(/<\/?[a-z][^>]*>/gi)) {
    if (!/^<\/?(?:p|br|div|span|strong|em|b|i|u|s|sub|sup|ol|ul|li|blockquote|pre|code|h[1-6]|a|hr)(?:\s+(?:(?:class|dir|align|data-note-origin|data-checked|data-list|target|rel)="[\w .-]*"|style="[\w :;.,%#()\-]*"|href="(?:https?:\/\/|mailto:)[^"<>]*"))*\s*\/?>$/i.test(match[0])
      || /(?:url|expression)\s*\(/i.test(match[0])) return false
  }
  return !/<[!?]/.test(content)
}

function validate(entries: unknown): asserts entries is Entry[] {
  const invalid = new TransferError('备份内容不完整或格式不受支持，请重新导出。')
  if (!Array.isArray(entries) || !entries.length) throw invalid
  const ids = new Set<string>()
  for (const item of entries) {
    if (!object(item) || typeof item.id !== 'string' || !/^[a-z0-9][\w-]{0,199}$/i.test(item.id)
      || item.id in Object.prototype || ids.has(item.id)
      || !timestamp(item.createdAt) || !timestamp(item.updatedAt)
      || (item.backupSourceUpdatedAt !== undefined && !timestamp(item.backupSourceUpdatedAt))
      || typeof item.content !== 'string' || !safeContent(item.content)
      || !MOODS.some(mood => mood.id === item.mood)
      || !Array.isArray(item.tags) || !item.tags.every(tag => typeof tag === 'string')
      || !Array.isArray(item.photos) || item.photos.length > MAX_NOTE_IMAGES || !item.photos.every(validPhoto)
      || (item.omitted !== undefined && (typeof item.omitted !== 'number' || !Number.isInteger(item.omitted)
        || item.omitted < 0 || item.omitted + item.photos.length > MAX_NOTE_IMAGES))) throw invalid
    ids.add(item.id)
  }
}

function recordData({ id, createdAt, updatedAt, content, mood, tags, backupSourceUpdatedAt }: RecordData): RecordData {
  return { id, createdAt, updatedAt, content, mood, tags, backupSourceUpdatedAt }
}

export function dateSpan(rows: RecordData[]) {
  let from = '', to = ''
  for (const row of rows) {
    const day = dayKey(row.createdAt)
    if (!from || day < from) from = day
    if (day > to) to = day
  }
  return { from, to }
}

export interface PhotoIssue { path: string; label: string }

export async function checkPhotos(rows: Note[], report: Report) {
  const issues: PhotoIssue[] = []
  const total = rows.reduce((sum, row) => sum + row.images.length, 0)
  let current = 0
  for (const row of rows) {
    for (const [index, path] of row.images.entries()) {
      report('正在检查图片 ' + (++current) + ' / ' + total + '…')
      const bytes = await readPhoto(path).catch(() => null)
      const reason = !bytes?.byteLength ? '找不到原图' : bytes.byteLength > MAX_NOTE_IMAGE_BYTES
        ? '超过 10 MB' : !photoType(bytes) ? '图片格式不支持' : ''
      if (reason) issues.push({ path, label: formatDateTime(row.createdAt) + ' · 第 ' + (index + 1) + ' 张 · ' + reason })
    }
  }
  return issues
}

export async function exportRecords(rows: Note[], report: Report, issues: PhotoIssue[] = []) {
  const entries: Entry[] = rows.map(row => ({ ...recordData(row), photos: [] }))
  validate(entries)
  const skip = new Set(issues.map(issue => issue.path))
  const now = new Date()
  const time = now.toTimeString().slice(0, 8).replace(/:/g, '')
  const filename = '时光记事_' + dayKey(now.toISOString()) + (skip.size ? '_缺图' : '') + '_' + time + '.sgnote'
  const total = rows.reduce((sum, row) => sum + row.images.length, 0) - issues.length
  let current = 0
  const destination = await saveBackup(filename, async write => {
    for (const [index, row] of rows.entries()) {
      for (const path of row.images) {
        if (skip.has(path)) {
          entries[index].omitted = (entries[index].omitted || 0) + 1
          continue
        }
        report('正在备份图片 ' + (++current) + ' / ' + total + '…')
        const bytes = await readPhoto(path).catch(() => null)
        if (!bytes || !photoType(bytes) || bytes.byteLength > MAX_NOTE_IMAGE_BYTES) {
          throw new TransferError(formatDateTime(row.createdAt) + ' 的图片读取失败，请重新导出。')
        }
        entries[index].photos.push({ size: bytes.byteLength, crc: checksum(bytes) })
        await write(bytes)
      }
    }
    validate(entries)
    const json = JSON.stringify(entries)
    if (json.length * 2 > MAX_INDEX) throw new TransferError('记录太多，请分日期导出。')
    const index = new DataView(new ArrayBuffer(json.length * 2))
    for (let i = 0; i < json.length; i++) index.setUint16(i * 2, json.charCodeAt(i), true)
    const footer = new DataView(new ArrayBuffer(16))
    footer.setUint32(0, MAGIC)
    footer.setUint32(4, VERSION)
    footer.setUint32(8, index.byteLength)
    footer.setUint32(12, checksum(index.buffer))
    await write(index.buffer)
    await write(footer.buffer)
  })
  return { destination, filename }
}

export async function inspectBackup(file: BackupFile) {
  const damaged = new TransferError('备份文件不完整，请重新传输或导出。')
  if (file.size < 16) throw damaged
  const footer = new DataView(await file.read(file.size - 16, 16))
  if (footer.getUint32(0) !== MAGIC) throw new TransferError('未识别到时光记事备份，请选择 .sgnote 文件。')
  if (footer.getUint32(4) !== VERSION) throw new TransferError('暂不支持此备份版本，请更新时光记事后再试。')
  const length = footer.getUint32(8)
  const start = file.size - length - 16
  if (start < 0 || !length || length % 2 || length > MAX_INDEX) throw damaged
  const bytes = await file.read(start, length)
  if (checksum(bytes) !== footer.getUint32(12)) throw damaged
  const view = new DataView(bytes)
  let json = ''
  for (let i = 0; i < length;) {
    const codes = new Uint16Array(Math.min(8192, (length - i) / 2))
    for (let j = 0; j < codes.length; j++, i += 2) codes[j] = view.getUint16(i, true)
    json += String.fromCharCode(...codes)
  }
  let entries: unknown
  try { entries = JSON.parse(json) } catch { throw damaged }
  validate(entries)
  const existing = new Set(getAllLocalNotes(true).map(row => row.id))
  let offset = 0
  const additions = []
  for (const entry of entries) {
    if (!existing.has(entry.id)) additions.push({ entry, offset })
    for (const photo of entry.photos) offset += photo.size
  }
  if (offset !== start) throw damaged
  const omitted = entries.reduce((sum, item) => sum + (item.omitted || 0), 0)
  const photos = entries.reduce((sum, item) => sum + item.photos.length, 0)
  return { file, ...dateSpan(entries), total: entries.length, additions, omitted, photos }
}

export type BackupPreview = Awaited<ReturnType<typeof inspectBackup>>

export async function importRecords(preview: BackupPreview, report: Report) {
  const saved: string[] = []
  const rows: Note[] = []
  try {
    for (const { entry, offset } of preview.additions) {
      report('正在导入 ' + (rows.length + 1) + ' / ' + preview.additions.length + ' 条…')
      const images: string[] = []
      let position = offset
      for (const photo of entry.photos) {
        const bytes = await preview.file.read(position, photo.size)
        const type = photoType(bytes)
        if (!type || bytes.byteLength !== photo.size || checksum(bytes) !== photo.crc) {
          throw new TransferError('备份图片损坏，未导入记录。请重新传输文件。')
        }
        const path = await storePhoto(bytes, type)
        saved.push(path)
        images.push(path)
        position += photo.size
      }
      rows.push({ ...recordData(entry), images, userId: 'local-device' })
    }
    if (!isLocalStorageMode()) throw new TransferError('请切换到本机存储后重试。')
    appendLocalNotes(rows)
    return dateSpan(rows).to
  } catch (error) {
    await removeLocalNoteImages(saved).catch(() => console.warn('[notes] import cleanup failed'))
    throw error
  }
}
