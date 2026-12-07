import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const base = process.env.NOTE_REVIEW_URL || 'http://localhost:5174'
const chrome = join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe')
const browser = await chromium.launch({ executablePath: process.env.NOTE_BROWSER_EXECUTABLE || (existsSync(chrome) ? chrome : undefined) })
const output = 'artifacts/note-assistant-review'
mkdirSync(output, { recursive: true })
const id = '11111111-1111-4111-8111-111111111111'
const older = { id, user_id: 'test-owner', created_at: '2026-09-09T04:00:00Z', updated_at: '2026-09-09T04:00:00Z',
  content: '旧笔记：山药粥', content_text: '旧笔记：山药粥', images: [], tags: [], mood: 'calm' }

try {
  for (const width of [320, 393]) {
    const context = await browser.newContext({
      viewport: { width, height: 852 },
      colorScheme: width === 320 ? 'light' : 'dark',
      reducedMotion: 'reduce'
    })
    const page = await context.newPage()
    const errors = []
    let mode = 'local'
    let access = 'allowed'
    let writes = 0
    let aiCalls = 0
    let saveAttempt
    let originalBatch
    let savedRows = []
    const todayRow = { ...older, id: '22222222-2222-4222-8222-222222222222', created_at: new Date().toISOString(), content: '当前笔记', content_text: '当前笔记' }
    const handwritten = { ...todayRow, id: '33333333-3333-4333-8333-333333333333', content: '<p>AI 生成</p>', content_text: 'AI 生成' }
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(12_000)
    await page.route('**/rest/v1/rpc/get_note_cloud_access', route => route.fulfill({
      json: route.request().headers().authorization === 'Bearer assistant-token' ? access : 'login'
    }))
    await page.route('**/rest/v1/notes*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === 'POST') {
        assert.equal(mode, 'cloud')
        assert.equal(request.headers().authorization, 'Bearer assistant-token')
        const batch = request.postDataJSON()
        assert.equal(batch.length, 2)
        assert.deepEqual(batch.map(row => row.content), ['喝奶180毫升', '排便一次'].map(
          text => `<p data-note-origin="ai">AI 生成</p><p>${text}</p>`
        ))
        const adjusted = new Date(batch[0].created_at)
        assert.equal(adjusted.getHours(), 8)
        assert.equal(adjusted.getMinutes(), 0)
        assert(batch.every(row => row.id && row.created_at && !('user_id' in row)))
        if (!originalBatch) {
          originalBatch = batch
          return route.fulfill({ status: 503, json: { message: '测试网络错误，请重试' } })
        }
        assert.deepEqual(batch, originalBatch)
        assert.match(request.headers().prefer, /ignore-duplicates/)
        savedRows = batch.map((row, i) => ({
          ...todayRow,
          ...row,
          content_text: 'AI 生成\n' + ['喝奶180毫升', '排便一次'][i],
          tags: i === 0 ? ['家人'] : []
        }))
        writes++
        return route.fulfill({ status: 201 })
      }
      const rows = [todayRow, ...(savedRows.length ? [handwritten, ...savedRows] : [])]
      const idFilter = url.searchParams.get('id')
      return route.fulfill({ json: idFilter ? [older, ...rows].filter(row => `eq.${row.id}` === idFilter) : rows })
    })
    await page.route('**/functions/v1/note-assistant', route => {
      assert.equal(mode, 'cloud')
      assert.equal(route.request().headers().authorization, 'Bearer assistant-token')
      aiCalls++
      const data = route.request().postDataJSON()
      if (data.action === 'split') return route.fulfill({ json: { entries: [
        { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', text: '喝奶180毫升', day: data.day, time: '07:00' },
        { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', text: '排便一次', day: data.day, time: null }
      ] } })
      if (data.action === 'summary') return route.fulfill({ json: {
        count: 1, truncated: false, highlights: [{ text: '当天有一条记录', sources: [todayRow] }]
      } })
      assert.equal(data.action, 'search')
      assert.equal(data.text, '山药粥')
      return route.fulfill({ json: { rows: [older], truncated: false } })
    })
    await page.goto(base)
    await page.locator('.tl-strip').waitFor()
    assert.equal(await page.getByText('当天小结', { exact: true }).count(), 0)
    await page.locator('[aria-label="搜索笔记"]').click()
    assert.equal(await page.getByText('智能搜索', { exact: true }).count(), 0)
    await page.locator('[aria-label="写一条新笔记"]').click()
    await page.locator('.editor-toolbar').waitFor()
    assert.equal(await page.locator('[aria-label="AI 整理"]').count(), 0)
    assert.equal(aiCalls, 0)

    mode = 'cloud'
    await page.evaluate(() => {
      // Uni H5 stores strings in this envelope in both development and release builds.
      const storeString = (key, data) => localStorage.setItem(key, JSON.stringify({ type: 'string', data }))
      storeString('note-storage-mode', 'cloud')
      storeString('note-session', JSON.stringify({
        access_token: 'assistant-token', refresh_token: 'refresh', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'test-owner' }
      }))
    })
    await page.goto(base)
    await page.reload()
    await page.getByLabel('打开日历，按日期查看').click()
    await page.getByLabel('查看当天小结').click()
    await page.getByText('生成小结', { exact: true }).click()
    await page.getByText('当天有一条记录', { exact: true }).waitFor()
    await page.getByText('AI 生成', { exact: true }).waitFor()
    assert.equal(await page.locator('.note-ai__source').count(), 1)
    await page.screenshot({ path: `${output}/summary-${width}.png` })
    await page.getByText('完成', { exact: true }).click()
    await page.locator('.note-sheet__panel').waitFor({ state: 'hidden' })

    await page.locator('[aria-label="搜索笔记"]').click()
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    const searchActionBounds = await page.locator('.tl-ai-link--search').boundingBox()
    assert(searchActionBounds && searchActionBounds.y >= 0 && searchActionBounds.y + searchActionBounds.height < 852,
      'AI search must remain reachable after scrolling while search is open')
    await page.locator('.tl-ai-link--search').click()
    const submit = page.locator('.note-ai__submit')
    await page.waitForFunction(() => document.querySelector('.note-ai__submit')?.hasAttribute('disabled'))
    const disabledFill = await submit.evaluate(el => getComputedStyle(el).backgroundColor)
    assert.notEqual(disabledFill, 'rgb(222, 222, 222)', 'disabled action must use the current theme')
    await page.locator('.note-ai textarea').fill('山药粥')
    await page.waitForFunction(() => {
      const button = document.querySelector('.note-ai__submit')
      return button && !button.hasAttribute('disabled')
    })
    await submit.evaluate(async el => { await Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {}))) })
    const colors = await submit.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }))
    const box = await submit.boundingBox()
    assert(box)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    try {
      await page.waitForFunction(() => document.querySelector('.note-ai__submit')?.classList.contains('button-hover'))
      assert.deepEqual(await submit.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color })), colors,
        'pressed primary button must retain its theme colors')
    } finally {
      await page.mouse.up()
    }
    await page.locator('.note-ai__source').filter({ hasText: '旧笔记：山药粥' }).waitFor()
    assert.equal(await page.getByText('AI 生成', { exact: true }).count(), 0)
    const labelFits = await page.locator('.note-ai__source').first().evaluate(button => {
      const label = button.querySelector('.note-ai__source-label')
      const outer = button.getBoundingClientRect()
      const inner = label.getBoundingClientRect()
      return inner.top >= outer.top + 7 && inner.bottom <= outer.bottom - 7 &&
        label.clientHeight >= parseFloat(getComputedStyle(label).fontSize) * 1.6
    })
    assert(labelFits, 'Chinese search labels need full line height and vertical breathing room')
    await page.screenshot({ path: output + '/search-' + width + '.png' })
    await page.locator('.note-ai__source').filter({ hasText: '旧笔记：山药粥' }).click()
    await page.locator('.ql-editor').getByText('旧笔记：山药粥', { exact: true }).waitFor()
    await page.locator('[aria-label="取消编辑"]').click()
    await page.locator('.tl-searchbar__cancel').click()

    await page.locator('[aria-label="写一条新笔记"]').click()
    await page.locator('[aria-label="AI 整理"]').click()
    await page.locator('.note-ai textarea').fill('7点喝奶180毫升，排便一次')
    await page.getByText('整理文字', { exact: true }).click()
    await page.getByText('保存 2 条', { exact: true }).waitFor()
    await page.getByText('AI 生成', { exact: true }).waitFor()
    assert.equal(writes, 0)
    assert.equal(originalBatch, undefined, 'no write before explicit confirmation')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await page.screenshot({ path: `${output}/split-${width}.png` })

    const dateButton = page.getByLabel(/^修改第 1 条的日期/)
    const timeButton = page.getByLabel(/^修改第 1 条的时间/)
    const dateLabel = dateButton.locator('uni-text').last()
    const timeLabel = timeButton.locator('uni-text').last()
    const originalDate = await dateLabel.innerText()
    await dateButton.click()
    const dateDialog = page.getByRole('dialog', { name: '选择日期' })
    await dateDialog.locator('uni-picker-view-column').nth(2).waitFor()
    assert.equal(await page.getByRole('dialog').count(), 1, 'date selection shares the AI sheet')
    await page.screenshot({ path: `${output}/date-${width}.png` })
    assert.equal(await dateDialog.locator('.note-ai__date-value').innerText(), originalDate)
    const dayColumn = dateDialog.locator('uni-picker-view-column').nth(2)
    const day = parseInt(await dayColumn.locator('.wd-picker-view__column-item--active').innerText(), 10)
    const otherDay = day === 1 ? 2 : day - 1
    await dayColumn.getByText(String(otherDay).padStart(2, '0') + '日', { exact: true }).click()
    await dateDialog.getByText(originalDate.replace(/\d+日$/, otherDay + '日'), { exact: true }).waitFor()
    await dateDialog.getByText('取消', { exact: true }).click()
    assert.equal(await dateLabel.innerText(), originalDate)

    await timeButton.click()
    const timeDialog = page.getByRole('dialog', { name: '选择时间' })
    await timeDialog.getByText('08时', { exact: true }).click()
    await timeDialog.getByText('08:00', { exact: true }).waitFor()
    await page.screenshot({ path: `${output}/time-${width}.png` })
    await timeDialog.getByText('完成', { exact: true }).click()
    assert.equal(await timeLabel.innerText(), '08:00')
    assert.equal(await dateLabel.innerText(), originalDate)

    await page.getByText('保存 2 条', { exact: true }).click()
    await page.getByText('测试网络错误，请重试', { exact: true }).waitFor()
    saveAttempt = page.waitForResponse(response => response.url().includes('on_conflict=id') && response.status() === 201)
    await page.getByText('保存 2 条', { exact: true }).click()
    await saveAttempt
    await page.locator('.tl-strip').waitFor()
    assert.equal(writes, 1)
    assert.equal(aiCalls, 3)

    const generatedCard = page.locator('.tl-card').filter({ hasText: '喝奶180毫升' })
    await generatedCard.locator('.tl-card__tags').getByText('AI 生成', { exact: true }).waitFor()
    assert.equal(await generatedCard.locator('.tl-card__rich').innerText(), '喝奶180毫升')
    assert.deepEqual(await generatedCard.locator('.note-tag__label').allTextContents(), ['家人', 'AI 生成'])
    const writtenCard = page.locator('.tl-card').filter({ has: page.locator('.tl-card__rich').getByText('AI 生成', { exact: true }) })
    assert.equal(await writtenCard.locator('.note-tag').count(), 0)
    assert.equal(await writtenCard.count(), 1)
    await page.getByText('已保存 2 条笔记', { exact: true }).waitFor({ state: 'hidden' })
    await page.screenshot({ path: `${output}/origin-timeline-${width}.png` })

    await generatedCard.locator('.tl-card__open').click()
    await page.locator('.ql-editor').getByText('喝奶180毫升', { exact: true }).waitFor()
    assert.equal(await page.locator('.ql-editor').innerText(), '喝奶180毫升')
    const originTag = page.locator('.editor-tags .note-tag').filter({ hasText: 'AI 生成' })
    await originTag.waitFor()
    assert.equal(await originTag.locator('.note-tag__remove').count(), 0)
    const regularTagBox = await page.locator('.editor-tags .note-tag--removable').boundingBox()
    const originTagBox = await originTag.boundingBox()
    assert(regularTagBox && originTagBox)
    assert(Math.abs(originTagBox.height - regularTagBox.height) < 1, 'note tags in the editor have the same visual height')
    assert(Math.abs(originTagBox.y - regularTagBox.y) < 1, 'user tag and AI origin share the same row')
    assert.equal(await page.locator('.editor-paper').getByText('AI 生成', { exact: true }).count(), 1)
    await page.screenshot({ path: `${output}/origin-editor-${width}.png` })
    await page.locator('[aria-label="取消编辑"]').click()

    access = 'denied'
    await page.reload()
    await page.getByText('云端存储不可用', { exact: true }).waitFor()
    assert.equal(await page.getByText('当天小结', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Passed at 320px light and 393px dark: AI access, summaries, search, date and time selection, batch retry, and provenance tags')
} finally {
  await browser.close()
}
