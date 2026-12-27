/** 防回归：真实 ZIP 中央目录读取、中文文件名与链接过滤，恶意路径必须在打开内容之前拒绝。全内存，无真实文件。 */
import { ZipFile } from 'yazl'
import { beforeEach, expect, it, vi } from 'vitest'
import iconv from 'iconv-lite'
const mocks = vi.hoisted(() => ({ buffer: Buffer.alloc(0) }))
vi.mock('yauzl', async original => {
  const actual = await original<typeof import('yauzl')>()
  return { ...actual, open: (_path: string, options: import('yauzl').Options, callback: (error: Error | null, zip?: import('yauzl').ZipFile) => void) => actual.fromBuffer(mocks.buffer, options, callback) }
})
import { visitZip } from './archive-zip'

async function makeZip(files: [string, string, number?][]) {
  const zip = new ZipFile(), chunks: Buffer[] = []
  const done = (async () => { for await (const chunk of zip.outputStream) chunks.push(Buffer.from(chunk)) })()
  for (const [name, content, mode] of files) zip.addBuffer(Buffer.from(content), name, mode ? { mode } : {})
  zip.end()
  await done
  return Buffer.concat(chunks)
}

beforeEach(() => { mocks.buffer = Buffer.alloc(0) })

it('读取中文嵌套条目，按需读取内容，跳过 UNIX 链接', async () => {
  mocks.buffer = await makeZip([['目录/文件.txt', 'hello'], ['link', '/outside', 0o120777]])
  const names: string[] = [], contents: string[] = []
  const log = vi.fn()
  await visitZip('/unused.zip', async (entry, open) => {
    names.push(entry.name)
    const chunks: Buffer[] = []
    for await (const chunk of await open()) chunks.push(chunk)
    contents.push(Buffer.concat(chunks).toString())
  }, { log })
  expect(names).toEqual(['目录/文件.txt'])
  expect(contents).toEqual(['hello'])
  expect(log).toHaveBeenCalledWith(expect.stringContaining('跳过链接'))
})

it('兼容无 UTF-8 标记的旧 Windows GBK 中文文件名', async () => {
  mocks.buffer = await makeZip([['ab.txt', 'content']])
  // 文件名与压缩内容无关，修改 local / central 两份同长度名字与 UTF-8 标记。
  const source = Buffer.from('ab.txt'), replacement = iconv.encode('中.txt', 'gb18030')
  for (let pos = mocks.buffer.indexOf(source); pos >= 0; pos = mocks.buffer.indexOf(source, pos + source.length)) replacement.copy(mocks.buffer, pos)
  for (let pos = 0; pos < mocks.buffer.length - 10; pos++) {
    const signature = mocks.buffer.readUInt32LE(pos)
    if (signature === 0x04034b50 || signature === 0x02014b50) {
      const flag = pos + (signature === 0x04034b50 ? 6 : 8)
      mocks.buffer.writeUInt16LE(mocks.buffer.readUInt16LE(flag) & ~0x800, flag)
    }
  }
  const names: string[] = []
  await visitZip('/unused.zip', async entry => { names.push(entry.name) })
  expect(names).toEqual(['中.txt'])
})

it('拒绝 ZIP 中央目录的路径穿越，取消后的读取及时结束', async () => {
  mocks.buffer = await makeZip([['safe.txt', 'content']])
  const needle = Buffer.from('safe.txt')
  for (let pos = mocks.buffer.indexOf(needle); pos >= 0; pos = mocks.buffer.indexOf(needle, pos + needle.length)) Buffer.from('../x.txt').copy(mocks.buffer, pos)
  const visit = vi.fn()
  await expect(visitZip('/unused.zip', visit)).rejects.toThrow('不安全路径')
  expect(visit).not.toHaveBeenCalled()
  const controller = new AbortController()
  controller.abort()
  await expect(visitZip('/unused.zip', visit, { signal: controller.signal })).rejects.toThrow()
})
