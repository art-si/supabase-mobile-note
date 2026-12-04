export const recordTemplates = [
  { kind: '喂奶', icon: 'bottle', quantity: { label: '奶量', unit: '毫升' }, remarkLabel: '备注' },
  { kind: '辅食', icon: 'bowl', quantity: null, remarkLabel: '食物与食量' },
  { kind: '排便', icon: 'diaper', quantity: null, remarkLabel: '性状与备注' },
  { kind: '睡眠', icon: 'moon', quantity: { label: '睡眠时长', unit: '分钟' }, remarkLabel: '备注' },
  { kind: '用药', icon: 'pill', quantity: null, remarkLabel: '药名、剂量与备注' },
] as const

export type RecordTemplate = typeof recordTemplates[number]
