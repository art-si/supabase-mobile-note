import { computed, ref, shallowRef, watch } from 'vue'
import { getAllLocalNotes } from '@/api/localNotes'
import { checkPhotos, dateSpan, exportRecords, importRecords, inspectBackup, TransferError, type BackupPreview, type PhotoIssue } from '@/api/noteTransfer'
import { chooseBackup, findBackups, folderScanMode, type FoundBackup } from '@/api/noteTransferFile'
import type { Note } from '@/api/types'
import { dayKey, formatDayKey } from '@/utils/format'
import { useNotesStore } from '@/stores/notes'

export function useNoteTransfer(onImported: (count: number) => void) {
  const store = useNotesStore()
  const action = ref<'export' | 'import' | ''>('')
  const range = ref(false)
  const from = ref('')
  const to = ref('')
  const calendar = ref<'from' | 'to' | ''>('')
  const rows = shallowRef<Note[]>([])
  const selected = computed(() => range.value ? rows.value.filter(row => {
    const day = dayKey(row.createdAt)
    return day >= from.value && day <= to.value
  }) : rows.value)
  const photos = computed(() => selected.value.reduce((count, row) => count + row.images.length, 0))
  const preview = shallowRef<BackupPreview>()
  const scanMode = folderScanMode()
  const found = shallowRef<FoundBackup[]>([])
  const scanHint = ref('')
  const fileList = computed(() => found.value.map(({ name, size }) => ({
    name, size: size < 1048576 ? Math.ceil(size / 1024) + ' KB' : (size / 1048576).toFixed(1) + ' MB'
  })))
  const issues = shallowRef<PhotoIssue[]>([])
  const issueLabels = computed(() => issues.value.map(issue => issue.label))
  watch(selected, () => { issues.value = [] })
  const error = ref('')
  const status = ref('')
  const done = ref('')
  const detail = ref('')
  const busy = computed(() => !!status.value)
  const exporting = computed(() => action.value === 'export')
  const count = computed(() => preview.value?.additions.length ?? 0)
  let request = 0

  async function scan(pickFolder = true) {
    const id = ++request
    error.value = ''
    scanHint.value = '正在查找备份…'
    try {
      const matches = await findBackups(pickFolder)
      if (id !== request) return
      if (matches) found.value = matches
      scanHint.value = !matches ? '' : matches.length ? '找到 ' + matches.length + ' 个备份文件，点选查看内容。'
        : pickFolder ? '所选文件夹里没有 .sgnote 文件。' : '未找到可直接读取的备份。'
    } catch {
      if (id === request) scanHint.value = '无法扫描，请手动选择备份文件。'
    }
  }

  function open(mode: 'export' | 'import') {
    request++
    action.value = mode
    error.value = done.value = detail.value = ''
    range.value = false
    preview.value = undefined
    rows.value = []
    found.value = []
    scanHint.value = ''
    if (mode === 'import' && scanMode === 'android') void scan(false)
    if (mode === 'export') {
      try {
        rows.value = getAllLocalNotes(true)
        const span = dateSpan(rows.value)
        from.value = span.from
        to.value = span.to
      } catch {
        error.value = '未能完整读取本机记录，请重新打开时光记事后再试。'
      }
    }
  }

  function close() {
    if (busy.value) return
    if (calendar.value) { calendar.value = ''; return }
    request++
    action.value = ''
    found.value = []
    preview.value = undefined
    rows.value = []
  }

  function select(day: string) {
    if (calendar.value === 'from') from.value = day
    else to.value = day
    error.value = ''
  }

  const report = (text: string) => { status.value = text }

  async function submit(fileIndex?: number) {
    if (busy.value) return
    if (done.value || preview.value && !count.value) return close()
    const id = ++request
    error.value = ''
    try {
      if (exporting.value) {
        report('正在准备备份…')
        if (!issues.value.length) {
          issues.value = await checkPhotos(selected.value, report)
          if (issues.value.length) return
        }
        const { destination, filename } = await exportRecords(selected.value, report, issues.value)
        if (destination === 'cancel') return
        const result = { download: '已发起下载', chat: '已发送备份', file: '已保存备份' }
        done.value = result[destination] + ' · ' + selected.value.length + ' 条记录 · ' + (photos.value - issues.value.length) + ' 张图片'
        detail.value = filename
      } else if (!preview.value) {
        const file = typeof fileIndex === 'number' ? found.value[fileIndex] : await chooseBackup()
        if (id !== request || !file) return
        report('正在识别备份…')
        preview.value = await inspectBackup(file)
      } else {
        report('正在导入…')
        const added = count.value
        const lastDay = await importRecords(preview.value, report)
        done.value = '已导入 ' + added + ' 条记录'
        const skipped = preview.value.total - added
        detail.value = (skipped ? '已跳过 ' + skipped + ' 条已有记录。' : '') + '打开时间轴即可查看' + formatDayKey(lastDay) + '的记录。'
        preview.value = undefined
        store.reset()
        store.selectedDay = lastDay
        onImported(added)
      }
    } catch (cause) {
      if (id !== request) return
      error.value = cause instanceof TransferError ? cause.message : exporting.value
        ? '导出未完成，请检查剩余空间或分日期重试。'
        : preview.value ? '未导入记录，请检查剩余空间和备份文件后重试。' : '无法读取文件，请重新选择备份。'
      preview.value = undefined
    } finally {
      if (id === request) status.value = ''
    }
  }

  const label = computed(() => {
    if (busy.value) return status.value
    if (done.value || preview.value && !count.value) return '完成'
    if (exporting.value && issues.value.length) return '跳过 ' + issues.value.length + ' 张图片并导出'
    if (exporting.value) return selected.value.length ? '导出 ' + selected.value.length + ' 条记录' : '导出备份'
    return preview.value ? '导入 ' + count.value + ' 条记录' : '选择备份文件'
  })

  function retryPhotos() {
    issues.value = []
    return submit()
  }

  return { action, open, close, select, submit, scanMode, scan, scanHint, fileList, retryPhotos, issueLabels, from, to, calendar, range, error, busy, exporting,
    done, detail, label, count, hasRows: computed(() => !!rows.value.length),
    selectedCount: computed(() => selected.value.length), photos,
    summary: computed(() => {
      const data = preview.value
      return data ? { total: data.total, from: data.from, to: data.to, skipped: data.total - count.value,
        photos: data.photos, omitted: data.omitted } : null
    }) }
}
