/** 防回归：多格式打包可回读、拒绝自包含与单流误用；失败不发布半包且清理临时输出。全内存文件系统。 */
import { Readable, Writable } from 'node:stream'
import { gunzipSync } from 'node:zlib'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ files: new Map<string, Buffer>(), directories: new Set<string>(),
  mkdir: vi.fn(), mkdtemp: vi.fn(), rm: vi.fn(), close: vi.fn(), link: vi.fn() }))
vi.mock('node:fs', async original => ({ ...(await original<typeof import('node:fs')>()),
  createReadStream: (path: string) => Readable.from([mocks.files.get(path) ?? Buffer.alloc(0)]),
  promises: {
    mkdir: mocks.mkdir, mkdtemp: mocks.mkdtemp, rm: mocks.rm,
    lstat: async (path: string) => {
      if (!mocks.files.has(path) && !mocks.directories.has(path)) throw new Error('ENOENT')
      return { isFile: () => mocks.files.has(path), isDirectory: () => mocks.directories.has(path), isSymbolicLink: () => false,
        size: mocks.files.get(path)?.length ?? 0, mode: 0o644, mtime: new Date() }
    },
    opendir: async (path: string) => (async function* () {
      for (const name of mocks.files.keys()) if (name.startsWith(path + '/') && !name.slice(path.length + 1).includes('/')) yield { name: name.slice(path.length + 1) }
    })(),
    open: async (path: string) => ({ close: mocks.close, createWriteStream: () => {
      const chunks: Buffer[] = []
      return new Writable({ write(chunk, _enc, done) { chunks.push(Buffer.from(chunk)); done() },
        final(done) { mocks.files.set(path, Buffer.concat(chunks)); done() } })
    } }),
    link: mocks.link
  }
}))
vi.mock('node:child_process', () => ({ spawn: vi.fn(() => { throw new Error('不得启动真实编解码器') }) }))
import { compressArchive } from './archive-compress'
import { visitTar } from './archive-tar'

beforeEach(() => {
  vi.resetAllMocks()
  mocks.files.clear(); mocks.directories.clear()
  mocks.files.set('/src/a.txt', Buffer.from('hello'))
  mocks.files.set('/src/b.txt', Buffer.from('world'))
  mocks.mkdtemp.mockResolvedValue('/out/.fizz-archive-test')
  mocks.close.mockResolvedValue(undefined)
  mocks.link.mockImplementation(async (from: string, to: string) => {
    if (mocks.files.has(to)) throw new Error('EEXIST')
    mocks.files.set(to, mocks.files.get(from)!)
  })
})

it('TAR.GZ 可容纳多个文件并按原名回读，GZ 单流保留文件内容', async () => {
  await compressArchive(['/src/a.txt', '/src/b.txt'], '/out/archive.tar.gz')
  const names: string[] = [], contents: string[] = []
  await visitTar(Readable.from([gunzipSync(mocks.files.get('/out/archive.tar.gz')!)]), async (entry, content) => {
    names.push(entry.name)
    const chunks: Buffer[] = []
    for await (const chunk of await content()) chunks.push(chunk)
    contents.push(Buffer.concat(chunks).toString())
  })
  expect(names).toEqual(['a.txt', 'b.txt'])
  expect(contents).toEqual(['hello', 'world'])
  await compressArchive(['/src/a.txt'], '/out/a.txt.gz')
  expect(gunzipSync(mocks.files.get('/out/a.txt.gz')!).toString()).toBe('hello')
  expect(mocks.rm).toHaveBeenCalledWith('/out/.fizz-archive-test', { recursive: true, force: true })
})

it('拒绝目录或多项使用 GZ，拒绝输出落到来源目录内部', async () => {
  mocks.directories.add('/src/folder')
  await expect(compressArchive(['/src/folder'], '/out/folder.gz')).rejects.toThrow('一个普通文件')
  await expect(compressArchive(['/src/a.txt', '/src/b.txt'], '/out/both.gz')).rejects.toThrow('一个普通文件')
  await expect(compressArchive(['/src/folder'], '/src/folder/archive.tar')).rejects.toThrow('内部')
  expect(mocks.link).not.toHaveBeenCalled()
})

it('发布时目标冲突也不会覆盖原文件，取消不发布半包', async () => {
  mocks.files.set('/out/a.gz', Buffer.from('original'))
  await expect(compressArchive(['/src/a.txt'], '/out/a.gz')).rejects.toThrow('EEXIST')
  expect(mocks.files.get('/out/a.gz')!.toString()).toBe('original')
  expect(mocks.rm).toHaveBeenCalled()
  mocks.link.mockClear()
  const controller = new AbortController()
  controller.abort()
  await expect(compressArchive(['/src/a.txt'], '/out/canceled.tar', { signal: controller.signal })).rejects.toThrow()
  expect(mocks.link).not.toHaveBeenCalled()
})
