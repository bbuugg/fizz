/** 防回归：TAR / PAX 长文件名、选择解压与 gzip 流式解码；不读写真实磁盘、不起子进程。 */
import { Readable } from 'node:stream'
import { pack } from 'tar-stream'
import { gzipSync } from 'node:zlib'
import { expect, it, vi } from 'vitest'
vi.mock('node:child_process', () => ({ spawn: vi.fn(() => { throw new Error('测试不得启动真实进程') }) }))
import { visitTar } from './archive-tar'
import { withArchiveCodec } from './archive-codecs'

async function collect(stream: AsyncIterable<unknown>) {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks)
}

it('顺序读取 TAR 并支持 PAX 中文长路径，跳过链接且不缓存整包', async () => {
  const tar = pack(), name = `${'长目录/'.repeat(30)}file.txt`
  const data = collect(tar)
  tar.entry({ name: 'folder/', type: 'directory' }).end(undefined)
  tar.entry({ name, type: 'file' }, 'hello')
  tar.entry({ name: 'link', type: 'symlink', linkname: '/outside' }).end(undefined)
  tar.finalize()
  const entries: string[] = [], content: string[] = []
  await visitTar(Readable.from([await data]), async (entry, open) => {
    entries.push(entry.name)
    if (!entry.isDir) content.push((await collect(await open())).toString())
  })
  expect(entries).toEqual(['folder/', name])
  expect(content).toEqual(['hello'])
})

it('gzip 编解码在流中完成，并传播损坏数据错误', async () => {
  const data = gzipSync('hello')
  expect((await withArchiveCodec(Readable.from([data]), 'gz', true, collect)).toString()).toBe('hello')
  const compressed = await withArchiveCodec(Readable.from(['world']), 'gz', false, collect)
  expect((await withArchiveCodec(Readable.from([compressed]), 'gz', true, collect)).toString()).toBe('world')
  await expect(withArchiveCodec(Readable.from(['broken']), 'gz', true, collect)).rejects.toThrow()
})

it('取消后的任务不会开始解码，消费失败会拆除流而不是挂起', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(withArchiveCodec(Readable.from(['x']), 'gz', true, collect, { signal: controller.signal })).rejects.toThrow()
  await expect(withArchiveCodec(Readable.from([gzipSync('hello')]), 'gz', true, async () => { throw new Error('写入失败') })).rejects.toThrow('写入失败')
})
