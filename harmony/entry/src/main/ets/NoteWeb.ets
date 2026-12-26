import { abilityAccessCtrl, common } from '@kit.AbilityKit'
import { window } from '@kit.ArkUI'
import { fileIo, picker } from '@kit.CoreFileKit'
import { util } from '@kit.ArkTS'
import { webview } from '@kit.ArkWeb'
import { resourceManager } from '@kit.LocalizationKit'

// A stable secure origin keeps notes and IndexedDB photos available across upgrades.
export const NOTE_ORIGIN = 'https://notes.invalid'
export const NOTE_PAGE = NOTE_ORIGIN + '/index.html'
// ArkWeb also invokes the bridge from bundled scripts. All content on this origin is served by localAssets.
export const BRIDGE_PERMISSION = '{"javascriptProxyPermission":{"urlPermissionList":[{"scheme":"https","host":"notes.invalid","port":"","path":""}]}}'

const mimeTypes: Record<string, string> = {
  'html': 'text/html', 'js': 'text/javascript', 'css': 'text/css', 'svg': 'image/svg+xml',
  'ttf': 'font/ttf', 'woff': 'font/woff', 'woff2': 'font/woff2',
  'png': 'image/png', 'webp': 'image/webp', 'json': 'application/json'
}

export function localAssets(resources: resourceManager.ResourceManager): webview.WebSchemeHandler {
  const scheme = new webview.WebSchemeHandler()
  scheme.onRequestStart((request, handler) => {
    const url = request.getRequestUrl()
    if (!url.startsWith(NOTE_ORIGIN + '/')) return false
    const path = url.slice(NOTE_ORIGIN.length + 1).split(/[?#]/)[0]
    const response = new webview.WebSchemeHandlerResponse()
    let bytes: Uint8Array | undefined
    if (/^(index\.html|(assets|static)\/[\w./-]+)$/.test(path) && !path.split('/').includes('..')) {
      try {
        bytes = resources.getRawFileContentSync('www/' + path)
      } catch (error) {
        console.warn('Missing bundled asset', path)
      }
    }
    // ArkWeb treats setUrl as a redirect. The local bytes are the response at the requested URL.
    response.setStatus(bytes ? 200 : 404)
    response.setStatusText(bytes ? 'OK' : 'Not Found')
    response.setMimeType(mimeTypes[path.slice(path.lastIndexOf('.') + 1)] || 'application/octet-stream')
    response.setHeaderByName('Cache-Control', 'no-store', true)
    handler.didReceiveResponse(response)
    if (bytes) handler.didReceiveResponseBody(bytes.buffer)
    handler.didFinish()
    return true
  })
  return scheme
}

export class NoteHost {
  private context: common.UIAbilityContext
  private backupFile?: fileIo.File

  constructor(context: common.UIAbilityContext) {
    this.context = context
  }

  hasLocationPermission(): boolean {
    try {
      return abilityAccessCtrl.createAtManager().checkAccessTokenSync(
        this.context.applicationInfo.accessTokenId, 'ohos.permission.APPROXIMATELY_LOCATION'
      ) === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED
    } catch (error) {
      console.warn('Unable to read weather location permission', error.message)
      return false
    }
  }

  exitApp(): void {
    this.context.terminateSelf().catch((error: Error) => console.error('Unable to close notes', error.message))
  }

  async setDark(dark: boolean): Promise<void> {
    const background = dark ? '#000000' : '#F2F2F7'
    AppStorage.setOrCreate('noteHarmonyBackground', background)
    try {
      const main = await window.getLastWindow(this.context)
      const foreground = dark ? '#FFFFFF' : '#1C1C1E'
      await main.setWindowSystemBarProperties({
        statusBarColor: background, statusBarContentColor: foreground,
        navigationBarColor: background, navigationBarContentColor: foreground
      })
    } catch (error) {
      console.warn('Unable to update system bars', error.message)
    }
  }

  async beginBackup(filename: string): Promise<string> {
    if (this.backupFile || !/^时光记事_[0-9_-]+(?:缺图_)?[0-9]+\.sgnote$/.test(filename)) return 'failed'
    try {
      const uris = await new picker.DocumentViewPicker(this.context).save({ newFileNames: [filename] })
      if (!uris.length) return 'cancel'
      this.backupFile = await fileIo.open(uris[0], fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC)
      return 'file'
    } catch (error) {
      return 'failed'
    }
  }

  async appendBackup(block: string): Promise<boolean> {
    const file = this.backupFile
    if (!file || block.length > 262144) return false
    try {
      const data = await new util.Base64Helper().decode(block)
      let offset = 0
      while (offset < data.byteLength) {
        const written = await fileIo.write(file.fd, data.buffer.slice(offset))
        if (!written) return false
        offset += written
      }
      return true
    } catch (error) {
      return false
    }
  }

  async closeBackup(): Promise<boolean> {
    const file = this.backupFile
    this.backupFile = undefined
    try {
      if (file) await fileIo.close(file)
      return true
    } catch (error) {
      return false
    }
  }

  async savePng(dataUrl: string, filename: string): Promise<string> {
    const prefix = 'data:image/png;base64,'
    if (!dataUrl.startsWith(prefix) || !/^时光记事-(\d{4}-\d{2}-\d{2}|搜索结果)-\d+\.png$/.test(filename)) return 'failed'
    try {
      const data = await new util.Base64Helper().decode(dataUrl.slice(prefix.length))
      const destinations = await new picker.DocumentViewPicker(this.context).save({ newFileNames: [filename] })
      if (!destinations.length) return 'cancel'
      const file = await fileIo.open(destinations[0], fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC)
      try {
        let offset = 0
        while (offset < data.byteLength) {
          const written = await fileIo.write(file.fd, offset === 0 ? data.buffer : data.buffer.slice(offset))
          if (written === 0) throw new Error('Incomplete PNG write')
          offset += written
        }
      } finally {
        await fileIo.close(file)
      }
      return 'file'
    } catch (error) {
      console.warn('Unable to save timeline image', error.message)
      return 'failed'
    }
  }
}
