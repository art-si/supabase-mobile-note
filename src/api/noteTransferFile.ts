import { H5_IMAGE_PREFIX } from './localNoteImages'
// #ifdef H5
import { Capacitor, registerPlugin } from '@capacitor/core'
import { readImageBlob, storeImageBlob } from './localNoteImages'
// #endif
// #ifdef MP-WEIXIN
import { runtimeFailure } from '@/vendor/mobile-pro/runtime-failure'
import { resolveLocalNoteImage } from './localNoteImages'
declare const wx: {
  env: { USER_DATA_PATH: string }
  shareFileMessage(options: UniNamespace.ShareFileMessageOption): void
  chooseMessageFile(options: UniNamespace.ChooseMessageFileOption): void
}
// #endif

export interface BackupFile {
  size: number
  read(offset: number, length: number): Promise<ArrayBuffer>
}
type Write = (bytes: ArrayBuffer) => Promise<void>
type Produce = (write: Write) => Promise<void>
type Destination = 'download' | 'file' | 'chat' | 'cancel'
export interface FoundBackup extends BackupFile { name: string }

export function folderScanMode(): 'android' | 'web' | '' {
  // #ifdef H5
  if (Capacitor.getPlatform() === 'android') return 'android'
  if (!window.NoteHarmony && 'webkitdirectory' in document.createElement('input')) return 'web'
  // #endif
  return ''
}

export async function findBackups(pickFolder: boolean): Promise<FoundBackup[] | undefined> {
  // #ifdef H5
  if (folderScanMode() === 'android') {
    type Listing = { cancelled?: boolean; files: { id: string; name: string; size: number }[] }
    const plugin = registerPlugin<{
      scan(): Promise<Listing>
      folder(): Promise<Listing>
      read(options: { id: string; offset: number; length: number }): Promise<{ data: string }>
    }>('NoteBackup')
    const result = await (pickFolder ? plugin.folder() : plugin.scan())
    if (result.cancelled) return
    return result.files.map(({ id, name, size }) => ({
      name, size,
      async read(offset, length) {
        const bytes = new Uint8Array(length)
        const chunk = 192 * 1024
        for (let i = 0; i < length; i += chunk) {
          const part = await plugin.read({ id, offset: offset + i, length: Math.min(chunk, length - i) })
          bytes.set(new Uint8Array(uni.base64ToArrayBuffer(part.data)), i)
        }
        return bytes.buffer
      }
    }))
  }
  if (pickFolder && folderScanMode() === 'web') return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.webkitdirectory = true
    input.oncancel = () => resolve(undefined)
    input.onchange = () => resolve(Array.from(input.files || [])
      .filter(file => /\.sgnote$/i.test(file.name))
      .sort((a, b) => b.lastModified - a.lastModified)
      .map(file => ({
        name: file.name, size: file.size,
        read: (offset, length) => file.slice(offset, offset + length).arrayBuffer()
      })))
    input.click()
  })
  // #endif
}

// #ifdef H5
async function rasterizeSvg(blob: Blob) {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || image.naturalWidth * image.naturalHeight > 16_000_000) throw new Error('Invalid size')
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}
// #endif

export async function readPhoto(path: string): Promise<ArrayBuffer> {
  // #ifdef H5
  let blob: Blob | undefined
  if (path.startsWith(H5_IMAGE_PREFIX)) blob = await readImageBlob(path)
  else if (/^(data:image\/|blob:)/i.test(path)) {
    const response = await fetch(path)
    if (response.ok) blob = await response.blob()
  }
  if (!blob) throw new Error('Missing photo')
  if (blob.type.startsWith('image/svg+xml')) blob = await rasterizeSvg(blob)
  return blob.arrayBuffer()
  // #endif
  // #ifdef MP-WEIXIN
  // Early WeChat versions stored the saved path without the note scheme.
  const filePath = await resolveLocalNoteImage(path)
  if (!/^(wxfile:\/\/|https?:\/\/(store|usr|tmp)\/)/.test(filePath)) throw new Error('Missing local photo')
  return new Promise((resolve, reject) => uni.getFileSystemManager().readFile({
    filePath, success: ({ data }) => typeof data === 'string' ? reject() : resolve(data), fail: reject
  }))
  // #endif
}

export async function storePhoto(bytes: ArrayBuffer, type: string): Promise<string> {
  // #ifdef H5
  return storeImageBlob(new Blob([bytes], { type: 'image/' + type }))
  // #endif
  // #ifdef MP-WEIXIN
  const filePath = wx.env.USER_DATA_PATH + '/note-restored-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + type
  await new Promise<void>((resolve, reject) => uni.getFileSystemManager().writeFile({
    filePath, data: bytes, success: () => resolve(), fail: reject
  }))
  return H5_IMAGE_PREFIX + encodeURIComponent(filePath)
  // #endif
}

export function chooseBackup(): Promise<BackupFile | null> {
  return new Promise((resolve, reject) => {
    // #ifdef H5
    const input = document.createElement('input')
    input.type = 'file'
    // Keep Android's document picker open to unknown file extensions.
    input.accept = '*/*'
    // #ifdef HARMONY_SHELL
    input.accept = 'application/octet-stream,.sgnote'
    // #endif
    input.oncancel = () => resolve(null)
    input.onchange = () => {
      const file = input.files?.[0]
      resolve(file ? {
        size: file.size,
        read: (offset, length) => file.slice(offset, offset + length).arrayBuffer()
      } : null)
    }
    input.click()
    // #endif
    // #ifdef MP-WEIXIN
    wx.chooseMessageFile({
      count: 1, type: 'file',
      success: ({ tempFiles }) => {
        const file = tempFiles[0]
        resolve(file ? {
          size: file.size,
          read: (position, length) => new Promise((done, fail) => uni.getFileSystemManager().readFile({
            filePath: file.path, position, length, fail,
            success: ({ data }) => typeof data === 'string' ? fail() : done(data)
          }))
        } : null)
      },
      fail: cause => runtimeFailure(cause) === 'cancel' ? resolve(null) : reject(cause)
    })
    // #endif
  })
}

// #ifdef H5
interface AndroidWriter {
  begin(options: { filename: string }): Promise<{ cancelled: boolean }>
  append(options: { data: string }): Promise<void>
  close(): Promise<void>
}

async function nativeWriter(): Promise<AndroidWriter | undefined> {
  // #ifdef HARMONY_SHELL
  const host = window.NoteHarmony
  if (host) return {
    begin: async ({ filename }: { filename: string }) => {
      const result = await host.beginBackup(filename)
      if (result === 'failed') throw new Error('Cannot open document')
      return { cancelled: result === 'cancel' }
    },
    append: async ({ data }: { data: string }) => {
      if (!await host.appendBackup(data)) throw new Error('Write failed')
    },
    close: async () => {
      if (!await host.closeBackup()) throw new Error('Close failed')
    }
  }
  // #endif
  if (Capacitor.getPlatform() === 'android') {
    // Resolving a promise with a Capacitor proxy calls a nonexistent native then().
    const plugin = registerPlugin<AndroidWriter>('NoteBackup')
    return { begin: plugin.begin, append: plugin.append, close: plugin.close }
  }
}
// #endif

export async function saveBackup(filename: string, produce: Produce): Promise<Destination> {
  // #ifdef H5
  const writer = await nativeWriter()
  if (writer) {
    if ((await writer.begin({ filename })).cancelled) return 'cancel'
    try {
      // Keep bridge messages small even for a multi-year photo library.
      const chunk = 192 * 1024
      await produce(async bytes => {
        for (let i = 0; i < bytes.byteLength; i += chunk) {
          await writer.append({ data: uni.arrayBufferToBase64(bytes.slice(i, i + chunk)) })
        }
      })
    } finally {
      await writer.close()
    }
    return 'file'
  }
  const parts: Blob[] = []
  await produce(async bytes => { parts.push(new Blob([bytes])) })
  const url = URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return 'download'
  // #endif
  // #ifdef MP-WEIXIN
  const fs = uni.getFileSystemManager()
  const filePath = wx.env.USER_DATA_PATH + '/' + filename
  fs.writeFileSync(filePath, '')
  try {
    await produce(data => new Promise<void>((resolve, reject) => fs.appendFile({
      filePath, data, success: () => resolve(), fail: reject
    })))
    return await new Promise<Destination>((resolve, reject) => wx.shareFileMessage({
      filePath, fileName: filename, success: () => resolve('chat'),
      fail: cause => runtimeFailure(cause) === 'cancel' ? resolve('cancel') : reject(cause)
    }))
  } finally {
    fs.unlink({ filePath, fail: () => console.warn('[notes] temporary backup cleanup failed') })
  }
  // #endif
}
