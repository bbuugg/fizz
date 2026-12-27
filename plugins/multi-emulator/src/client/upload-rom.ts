/** JSON + base64 串行分片，绝不提高公共 RPC 上限，也不在断连接时取消宿主任务。 */
import { ROM_CHUNK_BYTES, type SavedRom } from '../library'
import type { SystemId } from '../systems'
import { bytesToBase64 } from './rom'

type Rpc = (method: string, payload?: unknown) => Promise<unknown>

export async function saveRom(rpc: Rpc, rom: { name: string; system: SystemId; bytes: ArrayBuffer }, isCurrent: () => boolean): Promise<SavedRom> {
  let uploadId: string | undefined
  let finished = false
  const check = () => { if (!isCurrent()) throw new Error('ROM upload superseded') }
  try {
    check()
    const upload = await rpc('rom.upload.begin', { name: rom.name, system: rom.system, size: rom.bytes.byteLength }) as { id: string }
    uploadId = upload.id
    for (let offset = 0; offset < rom.bytes.byteLength; offset += ROM_CHUNK_BYTES) {
      check()
      const bytes = rom.bytes.slice(offset, offset + ROM_CHUNK_BYTES)
      await rpc('rom.upload.chunk', { id: uploadId, offset, base64: bytesToBase64(bytes) })
    }
    check()
    const saved = await rpc('rom.upload.finish', { id: uploadId }) as SavedRom
    finished = true
    return saved
  } finally {
    if (uploadId && !finished) await rpc('rom.upload.cancel', { id: uploadId }).catch(() => {})
  }
}
