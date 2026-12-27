/** 防回归：32 MiB ROM 经串行小包保存，不突破公共 RPC 上限，失败时清理临时上传。 */
import { describe, expect, it, vi } from 'vitest'
import { saveRom } from './upload-rom'

const metadata = { id: 'game-id', name: 'large.gba', size: 32 * 1024 * 1024, savedAt: '', system: 'gba' as const }

describe('saveRom', () => {
  it('完整传输 32 MiB，并等待上一片确认后才发送下一片', async () => {
    const received: Buffer[] = []
    let inflight = false
    const rpc = vi.fn(async (method: string, payload?: any): Promise<any> => {
      expect(inflight).toBe(false)
      inflight = true
      await Promise.resolve()
      inflight = false
      expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(16 * 1024 * 1024)
      if (method === 'rom.upload.begin') return { id: 'upload-1' }
      if (method === 'rom.upload.chunk') {
        expect(payload.offset).toBe(received.reduce((sum, part) => sum + part.length, 0))
        received.push(Buffer.from(payload.base64, 'base64'))
        return { ok: true }
      }
      if (method === 'rom.upload.finish') return metadata
      throw new Error(method)
    })
    const bytes = new Uint8Array(metadata.size)
    bytes[bytes.length - 1] = 123
    expect(await saveRom(rpc, { name: metadata.name, system: 'gba', bytes: bytes.buffer }, () => true)).toEqual(metadata)
    expect(Buffer.compare(Buffer.concat(received), Buffer.from(bytes))).toBe(0)
  })
  it('分片失败后显式取消临时上传，不调用完成接口', async () => {
    const rpc = vi.fn(async (method: string): Promise<any> => {
      if (method === 'rom.upload.begin') return { id: 'upload-1' }
      if (method === 'rom.upload.chunk') throw new Error('offline')
      return { ok: true }
    })
    await expect(saveRom(rpc, { name: 'a.nes', system: 'nes', bytes: new ArrayBuffer(2) }, () => true)).rejects.toThrow('offline')
    expect(rpc).toHaveBeenLastCalledWith('rom.upload.cancel', { id: 'upload-1' })
    expect(rpc.mock.calls.some(([method]) => method === 'rom.upload.finish')).toBe(false)
  })
  it('请求失效时不继续上传，并释放服务端暂存', async () => {
    let current = true
    const rpc = vi.fn(async (method: string): Promise<any> => {
      if (method === 'rom.upload.begin') { current = false; return { id: 'upload-1' } }
      return { ok: true }
    })
    await expect(saveRom(rpc, { name: 'a.nes', system: 'nes', bytes: new ArrayBuffer(2) }, () => current)).rejects.toThrow()
    expect(rpc).toHaveBeenLastCalledWith('rom.upload.cancel', { id: 'upload-1' })
  })
})
