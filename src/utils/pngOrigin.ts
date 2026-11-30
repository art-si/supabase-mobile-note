/** Mark a freshly rendered timeline PNG that includes AI-generated text (TC260-PG-20259A, B.2). */
export function labelGeneratedTimelinePng(buffer: ArrayBuffer): ArrayBuffer {
  const header = new DataView(buffer)
  if (buffer.byteLength < 45 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a
    || header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) {
    throw new Error('长图格式异常，请重新导出')
  }

  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12)
  const fields = { Label: '1', ContentProducer: '时光记事', ProduceID: id, ReservedCode1: '',
    ContentPropagator: '时光记事', PropagateID: id, ReservedCode2: '' }
  // PNG tEXt stores Latin-1. JSON Unicode escapes preserve the registered app name.
  const json = JSON.stringify({ AIGC: fields }).replace(/[^\x00-\x7f]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
  const chunk = Uint8Array.from('tEXtAIGC\0' + json, char => char.charCodeAt(0))
  let crc = 0xffffffff
  for (const byte of chunk) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }

  // Canvas encoders create a new PNG for every export. Keep all image bytes and original chunks.
  const afterHeader = 33
  const original = new Uint8Array(buffer)
  const result = new Uint8Array(original.length + chunk.length + 8)
  const view = new DataView(result.buffer)
  result.set(original.subarray(0, afterHeader))
  view.setUint32(afterHeader, chunk.length - 4)
  result.set(chunk, afterHeader + 4)
  view.setUint32(afterHeader + 4 + chunk.length, (crc ^ 0xffffffff) >>> 0)
  result.set(original.subarray(afterHeader), afterHeader + 8 + chunk.length)
  return result.buffer
}
