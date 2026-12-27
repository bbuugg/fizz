/** 防回归：异步打开目标前不能让源流提前流动丢数据；单流被过滤时须排空，TAR 选择解压不泄漏兄弟目录。 */
import { Readable, Writable } from 'node:stream'
import { gzipSync } from 'node:zlib'
import { pack } from 'tar-stream'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ input: Buffer.alloc(0), output: new Map<string, Buffer>() }))
vi.mock('node:fs', async original => ({ ...(await original<typeof import('node:fs')>()),
  createReadStream: () => Readable.from([mocks.input]),
  promises: {
    stat: async () => ({ size: mocks.input.length, isFile: () => true }),
    mkdir: vi.fn(async () => undefined),
    lstat: async (path: string) => {
      if (path.includes('.txt')) throw Object.assign(new Error('absent'), { code: 'ENOENT' })
      return { isDirectory: () => true, isSymbolicLink: () => false }
    },
    open: async (path: string) => {
      // 确保中间至少经过异步边界，以捕捉提前订阅 data 导致的空文件回归。
      await new Promise(resolve => setTimeout(resolve, 5))
      const chunks: Buffer[] = []
      return { createWriteStream: () => new Writable({ write(chunk, _enc, done) { chunks.push(Buffer.from(chunk)); done() },
        final(done) { mocks.output.set(path, Buffer.concat(chunks)); done() } }) }
    }
  }
}))
import { extractArchive, listArchive } from './archive'

beforeEach(() => { mocks.input = Buffer.alloc(0); mocks.output.clear() })

it('gzip 解压在异步创建目标期间保持完整数据，选择不匹配不会挂住', async () => {
  const original = Buffer.alloc(256 * 1024, 'x')
  mocks.input = gzipSync(original)
  expect((await listArchive('/archive/a.txt.gz')).entries).toEqual([{ name: 'a.txt', size: -1, isDir: false }])
  await expect(extractArchive('/archive/a.txt.gz', '/dest', { files: ['other.txt'] })).resolves.toBe(0)
  expect(mocks.output.size).toBe(0)
  await expect(extractArchive('/archive/a.txt.gz', '/dest')).resolves.toBe(1)
  expect(mocks.output.get('/dest/a.txt')).toEqual(original)
})

it('TAR 选择目录并去前缀，只输出该目录的内容', async () => {
  const tar = pack(), chunks: Buffer[] = []
  const collecting = (async () => { for await (const chunk of tar) chunks.push(chunk as Buffer) })()
  tar.entry({ name: 'folder/a.txt' }, 'hello')
  tar.entry({ name: 'folder-other/b.txt' }, 'outside')
  tar.finalize()
  await collecting
  mocks.input = Buffer.concat(chunks)
  await expect(extractArchive('/archive/a.tar', '/dest', { files: ['folder'], stripPrefix: 'folder' })).resolves.toBe(1)
  expect([...mocks.output.keys()]).toEqual(['/dest/a.txt'])
  expect(mocks.output.get('/dest/a.txt')!.toString()).toBe('hello')
})
