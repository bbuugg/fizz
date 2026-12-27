/** ZIP 随机访问中央目录，内容按条目流式解压，不把整个包读进内存。 */
import * as yauzl from 'yauzl'
import iconv from 'iconv-lite'
import type { Readable } from 'node:stream'
import type { FmArchiveEntry } from '@fizz/contracts/agent-api'
import { archivePath, MAX_ARCHIVE_ENTRIES, type ArchiveContext } from './archive-paths'

export type ArchiveVisitor = (entry: FmArchiveEntry, content: () => Promise<Readable>) => Promise<void>

function zipName(entry: yauzl.Entry): string {
  const bytes = entry.fileName as unknown as Buffer
  const utf8 = bytes.toString('utf8')
  // UTF-8 标记优先；未标记但可往返的 UTF-8 不误判成 GBK。兼容旧 Windows 中文 ZIP。
  return entry.generalPurposeBitFlag & 0x800 || Buffer.from(utf8).equals(bytes) ? utf8 : iconv.decode(bytes, 'gb18030')
}

export async function visitZip(path: string, visit: ArchiveVisitor, context: ArchiveContext = {}): Promise<void> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, decodeStrings: false, autoClose: false, validateEntrySizes: true },
      (err, file) => err ? reject(err) : file ? resolve(file) : reject(new Error('无法打开 ZIP')))
  })
  let active: Readable | undefined
  const abort = () => { active?.destroy(context.signal?.reason); zip.close() }
  context.signal?.addEventListener('abort', abort, { once: true })
  try {
    context.signal?.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      let count = 0, ended = false
      zip.once('error', reject)
      zip.once('end', () => { ended = true; resolve() })
      zip.once('close', () => { if (!ended) reject(context.signal?.reason ?? new Error('ZIP 读取中断')) })
      zip.on('entry', (entry: yauzl.Entry) => {
        void (async () => {
          context.signal?.throwIfAborted()
          if (++count > MAX_ARCHIVE_ENTRIES) throw new Error('压缩包条目过多')
          const name = archivePath(zipName(entry))
          const mode = (entry.externalFileAttributes >>> 16) & 0xf000
          if (mode === 0xa000 || (mode && mode !== 0x8000 && mode !== 0x4000)) {
            context.log?.(`跳过链接或特殊条目：${name}`)
          } else if (name) {
            const isDir = zipName(entry).endsWith('/') || mode === 0x4000
            await visit({ name: name + (isDir ? '/' : ''), isDir, size: isDir ? 0 : entry.uncompressedSize },
              () => new Promise<Readable>((resolve, reject) => {
                zip.openReadStream(entry, (err, stream) => {
                  if (err) reject(err)
                  else if (stream) { active = stream; resolve(stream) }
                  else reject(new Error('无法读取 ZIP 条目'))
                })
              }))
            active = undefined
          }
          zip.readEntry()
        })().catch(reject)
      })
      zip.readEntry()
    })
  } finally {
    context.signal?.removeEventListener('abort', abort)
    active?.destroy()
    zip.close()
  }
}
