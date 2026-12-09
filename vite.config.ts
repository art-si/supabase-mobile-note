import { defineConfig, type Plugin } from 'vite'
import getPort, { portNumbers } from 'get-port'
import uniPlugin from '@dcloudio/vite-plugin-uni'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import manifest from './src/manifest.json'

const uni = (uniPlugin as unknown as { default?: typeof uniPlugin }).default || uniPlugin
const noteVersion = process.env.UNI_CUSTOM_SCRIPT === 'harmony-web'
  ? JSON.parse(readFileSync(resolve('harmony/AppScope/app.json5'), 'utf8')).app.versionName as string
  : manifest.versionName

const mobilePortPlugin = (isPreview?: boolean): Plugin => ({
  name: 'mobile-h5-port',
  apply: 'serve',
  async configResolved(config) {
    const server = isPreview ? config.preview : config.server
    const start = server.port
    // Keep Vite's or the caller's starting point; check all local addresses, not just the wildcard bind.
    if (start && !server.strictPort) server.port = await getPort({ port: start < 1024 ? start : portNumbers(start, 65535) })
  }
})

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
  }
})

export default defineConfig(({ isPreview }) => ({
  define: { __NOTE_VERSION__: JSON.stringify(noteVersion) },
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
  plugins: [uni(), mobilePortPlugin(isPreview), h5OutputPlugin(), miniScreenshotPlugin()]
}))
