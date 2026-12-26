/** 防止慢写盘打乱下载顺序、未知大小伪造百分比，或取消后继续将数据交给宿主。 */
import { describe, expect, it, vi } from 'vitest'
import { downloadFile } from './download-file'

function response(headers: Record<string, string>) {
  return new Response(new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new Uint8Array([1, 2]))
    controller.enqueue(new Uint8Array([3]))
    controller.close()
  } }), { headers })
}

describe('下载进度', () => {
  it('按实际写入字节回报进度，不并发追加', async () => {
    const progress = vi.fn()
    const bytes: number[] = []
    await downloadFile('/file', 'a', {
      fetchImpl: async () => response({ 'content-length': '3' }), onProgress: progress,
      write: async (chunk) => { await Promise.resolve(); bytes.push(...chunk) }
    })
    expect(bytes).toEqual([1, 2, 3])
    expect(progress.mock.calls).toEqual([[0, 3], [2, 3], [3, 3]])
  })

  it('压缩响应没有可用总长；即使桥不转发 signal，取消后也不再写第二片', async () => {
    const controller = new AbortController()
    const write = vi.fn(async () => controller.abort())
    const progress = vi.fn()
    await expect(downloadFile('/file', 'a', {
      fetchImpl: async () => response({ 'content-length': '1', 'content-encoding': 'gzip' }),
      signal: controller.signal, write, onProgress: progress
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(write).toHaveBeenCalledTimes(1)
    expect(progress).toHaveBeenLastCalledWith(2, 0)
  })

  it('使用宿主分片接口时显式请求流式响应，并拒绝提前 EOF', async () => {
    const fetchImpl = vi.fn(async () => response({ 'content-length': '4' }))
    await expect(downloadFile('/file', 'a', { fetchImpl, write: async () => {} })).rejects.toThrow('长度不符')
    expect(fetchImpl).toHaveBeenCalledWith('/file', expect.objectContaining({ fizzStream: true }))
  })

  it('空文件也创建目标', async () => {
    const write = vi.fn(async () => {})
    await downloadFile('/empty', 'a', { fetchImpl: async () => new Response(null), write })
    expect(write).toHaveBeenCalledWith(new Uint8Array())
  })
})
