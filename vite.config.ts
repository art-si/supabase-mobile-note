import { defineConfig, type Plugin } from 'vite'
import getPort from 'get-port'
import uniPlugin from '@dcloudio/vite-plugin-uni'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { createServer, type Server as NetServer } from 'node:net'
import manifest from './src/manifest.json'
import { weixinPageBack } from './scripts/vendor/mobile-page-back.mjs'

const uni = (uniPlugin as unknown as { default?: typeof uniPlugin }).default || uniPlugin
const noteVersion = process.env.UNI_CUSTOM_SCRIPT === 'harmony-web'
  ? JSON.parse(readFileSync(resolve('harmony/AppScope/app.json5'), 'utf8')).app.versionName as string
  : manifest.versionName

const mobilePortPlugin = (isPreview?: boolean): Plugin => {
  let reservation: NetServer | undefined
  const release = () => {
    const current = reservation
    reservation = undefined
    current?.close()
  }
  const reserve = (port: number) => new Promise<NetServer | undefined>((resolve, reject) => {
    const server = createServer().unref()
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve(undefined)
      else reject(error)
    })
    server.listen({ port, host: '127.0.0.1' }, () => resolve(server))
  })
  return {
    name: 'mobile-h5-port',
    apply: 'serve',
    async configResolved(config) {
      const server = isPreview ? config.preview : config.server
      const start = server.port
      if (!start) return
      let from = start
      while (from <= 65535) {
        function* candidates() {
          for (let port = from; port <= 65535; port++) yield port
        }
        const available = await getPort({ port: server.strictPort ? start : candidates() })
        if (server.strictPort && available !== start) throw new Error(`Port ${start} is already in use`)
        if (available < from) throw new Error(`No available port at or above ${start}`)
        // Hold loopback through startup so other Windows apps cannot select the same number.
        reservation = process.platform === 'win32' ? await reserve(available) : undefined
        if (process.platform === 'win32' && !reservation) {
          if (server.strictPort) throw new Error(`Port ${start} is already in use`)
          from = available + 1
          continue
        }
        server.port = available
        return
      }
      throw new Error(`No available port at or above ${start}`)
    },
    configureServer(server) {
      if (!server.httpServer) return release()
      server.httpServer.once('listening', release).once('error', release).once('close', release)
    },
    configurePreviewServer(server) {
      server.httpServer.once('listening', release).once('error', release).once('close', release)
    }
  }
}

const h5OutputPlugin = (): Plugin => ({
  name: 'note-h5-output',
  apply: 'build',
  enforce: 'post',
  outputOptions(options) {
    // Uni-app names third-party chunks after ../node_modules. Harmony omits dotfiles from rawfile.
    if (process.env.UNI_CUSTOM_SCRIPT === 'harmony-web') options.chunkFileNames = 'assets/chunk-[hash].js'
    return options
  },
  writeBundle(outputOptions: { dir?: string }) {
    if (process.env.UNI_PLATFORM !== 'h5' || !outputOptions.dir) return
    if (process.env.UNI_CUSTOM_SCRIPT === 'harmony-web') return

    const outputPath = resolve(outputOptions.dir, '.nojekyll')
    mkdirSync(dirname(outputPath), { recursive: true })
    writeFileSync(outputPath, '')
  }
})

// Uni-app does not bundle a native WeChat component referenced only in pages.json.
const miniScreenshotPlugin = () => ({
  name: 'mini-screenshot-component',
  writeBundle(outputOptions: { dir?: string }) {
    if (process.env.UNI_PLATFORM !== 'mp-weixin' || !outputOptions.dir) return
    const target = resolve(outputOptions.dir, 'wxcomponents/wxml2canvas')
    cpSync(resolve('node_modules/wxml2canvas-2d/miniprogram_dist'), target, { recursive: true })
    cpSync(resolve('node_modules/wxml2canvas-2d/LICENSE'), resolve(target, 'LICENSE'))

    // wxml2canvas 1.3.8 reads device metrics when the home page registers, before any export.
    const constants = resolve(target, 'constants.js')
    const source = readFileSync(constants, 'utf8')
    const original = 'wx.getSystemInfoSync()'
    if (!source.includes(original)) throw new Error('Recheck wxml2canvas device metrics after dependency update')
    writeFileSync(constants, source.replace(original, `(() => {
  const read = method => {
    try { return method && method.call(wx) || {} }
    catch (error) { console.warn('wxml2canvas device metrics unavailable', error); return {} }
  }
  const { platform } = read(wx.getDeviceInfo)
  const { pixelRatio, windowWidth } = read(wx.getWindowInfo)
  const legacy = platform && pixelRatio && windowWidth ? {} : read(wx.getSystemInfoSync)
  return {
    platform: platform || legacy.platform || '',
    pixelRatio: pixelRatio || legacy.pixelRatio || 1,
    windowWidth: windowWidth || legacy.windowWidth || 375
  }
})()`))
  }
})

export default defineConfig(({ isPreview }) => ({
  define: {
    __NOTE_VERSION__: JSON.stringify(noteVersion),
    // WeChat's filesystem cannot read packaged fonts for the native screenshot canvas.
    __NOTE_EXPORT_FONT__: JSON.stringify(process.env.UNI_PLATFORM === 'mp-weixin'
      ? readFileSync(resolve('src/static/icons/note-icons.ttf'), 'base64')
      : '')
  },
  // Uni preserves symlinks. Resolve Pinia from Note so its private dependencies
  // also come from Note's lockfile when the workbench builds this checkout.
  resolve: { alias: { pinia: dirname(createRequire(import.meta.url).resolve('pinia/package.json')) } },
  // 使用相对资源路径，兼容 https://<user>.github.io/<repository>/ 形式的 GitHub Pages。
  base: process.env.UNI_PLATFORM === 'h5' ? './' : '/',
  server: {
    watch: { ignored: ['**/.artifacts/**', '**/artifacts/**', '**/android/**', '**/harmony/**'] }
  },
  css: {
    preprocessorOptions: {
      scss: {
        // Uni-app 依赖仍有旧式 Sass API；只屏蔽依赖层弃用提示。
        quietDeps: true,
        silenceDeprecations: ['import', 'global-builtin']
      }
    }
  },
  build: {
    rolldownOptions: {
      checks: {
        // 关闭仅用于性能诊断的插件耗时提示，构建错误仍会正常抛出。
        pluginTimings: false
      }
    }
  },
  plugins: [
    process.env.UNI_PLATFORM === 'mp-weixin' && weixinPageBack(resolve('src'), '@/vendor/mobile-pro/root-back'),
    uni(), mobilePortPlugin(isPreview), h5OutputPlugin(), miniScreenshotPlugin()
  ]
}))
