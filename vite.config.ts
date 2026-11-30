import { defineConfig, type Plugin } from 'vite'
import uniPlugin from '@dcloudio/vite-plugin-uni'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const uni = (uniPlugin as unknown as { default?: typeof uniPlugin }).default || uniPlugin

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

export default defineConfig({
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
  plugins: [uni(), h5OutputPlugin(), miniScreenshotPlugin()]
})
