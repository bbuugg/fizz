/** TAR / PAX / GNU 长路径由 tar-stream 解析，逐项消费，不缓存整个解压后的 TAR。 */
import { extract } from 'tar-stream'
import { Readable } from 'node:stream'
import { finished, pipeline } from 'node:stream/promises'
import { archiveByteLimit, archivePath, MAX_ARCHIVE_ENTRIES, type ArchiveContext } from './archive-paths'
import type { ArchiveVisitor } from './archive-zip'

export async function visitTar(input: Readable, visit: ArchiveVisitor, context: ArchiveContext = {}): Promise<void> {
  const unpack = extract()
  let count = 0
  unpack.on('entry', (header, source, next) => {
    const stream = Readable.from(source)
    stream.on('error', () => {})
    void (async () => {
      context.signal?.throwIfAborted()
      if (++count > MAX_ARCHIVE_ENTRIES) throw new Error('压缩包条目过多')
      const name = archivePath(header.name)
      // 不移植参考实现的 symlink 写盘逻辑：链接不能成为后续文件写出目标树的跳板。
      if (name && (header.type === 'file' || header.type === 'directory')) {
        const isDir = header.type === 'directory'
        await visit({ name: name + (isDir ? '/' : ''), isDir, size: header.size ?? 0 }, async () => stream)
      } else if (name) context.log?.(`跳过链接或特殊条目：${name}`)
      stream.resume()
      await finished(stream)
      next()
    })().catch(err => { stream.destroy(); unpack.destroy(err) })
  })
  await pipeline(input, archiveByteLimit(), unpack, { signal: context.signal })
}
