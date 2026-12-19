import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright'

const root = resolve(import.meta.dirname, '..')
const source = await readFile(join(root, 'src/static/favicon.svg'), 'utf8')
const media = 'harmony/AppScope/resources/base/media'
const android = 'android/app/src/main/res/drawable-nodpi'
const chrome = join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe')
const browser = await chromium.launch({
  executablePath: process.env.NOTE_BROWSER_EXECUTABLE || (existsSync(chrome) ? chrome : undefined)
})

try {
  const page = await browser.newPage()
  async function render(file, size, variant) {
    const png = await page.evaluate(async ({ source, size, variant }) => {
      const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
      const tile = svg.querySelector('#tile')
      if (!tile) throw new Error('Missing #tile in favicon.svg')
      // The launcher and stores apply their own masks. Only in-app marks have rounded corners.
      if (variant !== 'rounded') tile.removeAttribute('rx')
      if (variant === 'foreground' || variant === 'adaptive') tile.remove()
      // Android shows the middle 72 dp of a 108 dp adaptive layer.
      if (variant === 'adaptive') svg.setAttribute('viewBox', '-16 -16 96 96')
      if (variant === 'background' || variant === 'adaptive-background') {
        if (variant === 'adaptive-background') {
          svg.querySelector('#blue').setAttribute('gradientTransform', 'translate(.166667 .166667) scale(.666667)')
        }
        for (const child of [...svg.children]) {
          if (child !== tile && child.localName !== 'defs') child.remove()
        }
      }
      svg.setAttribute('width', String(size))
      svg.setAttribute('height', String(size))
      const image = new Image()
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      canvas.getContext('2d').drawImage(image, 0, 0)
      return canvas.toDataURL('image/png').split(',')[1]
    }, { source, size, variant })
    const output = join(root, file)
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, Buffer.from(png, 'base64'))
  }
  await render('src/static/brand/app-mark.png', 192, 'rounded')
  await render('brand/app-icon.png', 1024, 'square')
  await render(join(android, 'note_mark.png'), 192, 'rounded')
  await render(join(android, 'note_background.png'), 432, 'adaptive-background')
  await render(join(android, 'note_foreground.png'), 432, 'adaptive')
  await render(join(media, 'note_launcher_foreground.png'), 1024, 'foreground')
  await render(join(media, 'note_launcher_background.png'), 1024, 'background')
  await render(join(media, 'note_splash.png'), 216, 'rounded')
} finally {
  await browser.close()
}
