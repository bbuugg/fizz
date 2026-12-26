/** 防回归：下载按需拉取，取消、写失败或提交失败都不能破坏用户的原文件。 */
import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDownload, pullBody } from './download'

describe('桌面下载', () => {
  it('两个响应各自按需拉取，不等待 EOF，也不读取整个响应', async () => {
    const source = () => {
      const pull = vi.fn((c: ReadableStreamDefaultController<Uint8Array>) => c.enqueue(Uint8Array.of(1)))
      const cancel = vi.fn()
      const stream = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 })
      return { body: pullBody(stream), pull, cancel }
    }
    const a = source(), b = source()
    await Promise.all([a.body.read(), b.body.read()])
    for (const item of [a, b]) {
      expect(item.pull).toHaveBeenCalledOnce()
      await item.body.cancel()
      expect(item.cancel).toHaveBeenCalledOnce()
    }
  })

  it('上游一次交出大 Buffer 也不能跨 IPC 克隆整份底层存储', async () => {
    const body = pullBody(new ReadableStream<Uint8Array>({ start(c) {
      c.enqueue(Buffer.alloc(1024 * 1024 + 1, 7))
      c.close()
    } }))
    expect((await body.read())?.buffer.byteLength).toBe(1024 * 1024)
    expect((await body.read())?.buffer.byteLength).toBe(1)
    expect(await body.read()).toBeNull()
  })

  it('提交失败不删除已有目录，也不留下临时文件', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-download-'))
    try {
      const target = await mkdtemp(join(dir, 'original-'))
      const file = await createDownload(target)
      await expect(file.finish(true)).rejects.toThrow()
      expect(await readdir(target)).toEqual([])
      expect(await readdir(dir)).toHaveLength(1)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it.each(['abort', 'write-error', 'done', 'empty'])('%s：只有成功提交才能替换目标', async mode => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-download-'))
    try {
      const target = join(dir, 'file')
      await writeFile(target, 'original')
      const download = await createDownload(target)
      if (mode !== 'empty') await download.write(Buffer.from('first'))
      expect(await readFile(target, 'utf8')).toBe('original')
      if (mode === 'write-error') {
        await expect(download.write(null as unknown as Uint8Array)).rejects.toThrow()
      }
      if (mode === 'done') await download.write(Buffer.from('last'))
      await download.finish(mode === 'done' || mode === 'empty')
      expect(await readFile(target, 'utf8')).toBe(mode === 'done' ? 'firstlast' : mode === 'empty' ? '' : 'original')
      expect(await readdir(dir)).toEqual(['file'])
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
