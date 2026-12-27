/** 有界的短期 ROM 上传暂存；只在收齐后交给原库校验、去重、配额与持久化。 */
import { randomUUID } from 'node:crypto'
import { ROM_CHUNK_BYTES, type SavedRom } from '../library'
import { validateRomFile } from '../client/rom'
import { parseRomIdentity } from './library'

type Identity = ReturnType<typeof parseRomIdentity>
type Session = Identity & { bytes: Buffer; offset: number; committing: boolean; timer: ReturnType<typeof setTimeout> }
const TTL_MS = 5 * 60 * 1000
const MAX_UPLOADS = 2

export function createRomUploads<T = SavedRom>(save: (payload: unknown) => Promise<T>) {
  const sessions = new Map<string, Session>()
  let disposed = false
  function release(id: string) {
    const session = sessions.get(id)
    if (session) clearTimeout(session.timer)
    sessions.delete(id)
  }
  function expiry(id: string) {
    const timer = setTimeout(() => release(id), TTL_MS)
    timer.unref?.()
    return timer
  }
  function find(payload: unknown) {
    const input = payload as { id?: unknown } | null
    const id = input?.id
    const session = typeof id === 'string' ? sessions.get(id) : undefined
    if (!session || typeof id !== 'string' || session.committing) throw new Error('上传已过期或正在保存，请重新导入')
    return { id, session }
  }
  return {
    begin(payload: unknown) {
      if (disposed) throw new Error('上传服务已卸载')
      const input = payload as { name?: unknown; system?: unknown; size?: unknown } | null
      const identity = parseRomIdentity(input?.name, input?.system)
      const size = input?.size
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) throw new Error('无效的 ROM 大小')
      const problem = validateRomFile({ name: identity.name, size }, identity.system)
      if (problem) throw new Error(problem)
      if (sessions.size >= MAX_UPLOADS) throw new Error('同时上传的文件过多，请稍后重试')
      const id = randomUUID()
      sessions.set(id, { ...identity, bytes: Buffer.alloc(size), offset: 0, committing: false, timer: expiry(id) })
      return { id }
    },
    chunk(payload: unknown) {
      const { id, session } = find(payload)
      const { offset, base64 } = payload as { offset?: unknown; base64?: unknown }
      if (offset !== session.offset) throw new Error('ROM 分片顺序错误')
      if (typeof base64 !== 'string' || !base64 || base64.length > 4 * Math.ceil(ROM_CHUNK_BYTES / 3)
        || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error('无效的 ROM 分片')
      const bytes = Buffer.from(base64, 'base64')
      if (!bytes.length || bytes.length > ROM_CHUNK_BYTES || session.offset + bytes.length > session.bytes.length
        || bytes.toString('base64') !== base64) throw new Error('ROM 分片大小或编码错误')
      bytes.copy(session.bytes, session.offset)
      session.offset += bytes.length
      clearTimeout(session.timer)
      session.timer = expiry(id)
      return { ok: true }
    },
    async finish(payload: unknown) {
      const { id, session } = find(payload)
      if (session.offset !== session.bytes.length) throw new Error('ROM 尚未上传完整')
      session.committing = true
      clearTimeout(session.timer)
      try {
        return await save({ name: session.name, system: session.system, base64: session.bytes.toString('base64') })
      } finally { release(id) }
    },
    cancel(payload: unknown) {
      const id = (payload as { id?: unknown } | null)?.id
      // 提交已开始时由 finish 收尾，不能提前释放名额让并发暂存突破上限。
      if (typeof id === 'string' && !sessions.get(id)?.committing) release(id)
      return { ok: true }
    },
    dispose() {
      disposed = true
      for (const id of sessions.keys()) release(id)
    }
  }
}
