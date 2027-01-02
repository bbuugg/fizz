/** 归档读取门面。格式、流式解码、路径安全分开维护；读列表绝不把归档整体读进内存。 */
import { createReadStream, promises as fs } from 'node:fs'
import { basename, resolve } from 'node:path'
import { finished, pipeline } from 'node:stream/promises'
import type { FmExtractOptions } from '@fizz/workspace/archive'
import { fmArchiveFormat } from '@fizz/workspace/archive'
import type { FmArchiveEntry } from '@fizz/workspace'
import { withArchiveCodec } from './archive-codecs'
import { archiveByteLimit, ensureArchiveDirectory, extractionName, MAX_ARCHIVE_BYTES, openArchiveOutput,
  validateExtractOptions, type ArchiveContext } from './archive-paths'
import { visitTar } from './archive-tar'
import { visitZip, type ArchiveVisitor } from './archive-zip'

export { fmArchiveFormat as formatOf } from '@fizz/workspace/archive'

async function visitArchive(path: string, visit: ArchiveVisitor, context: ArchiveContext = {}) {
  const format = fmArchiveFormat(path)
  if (!format) throw new Error('不支持此归档格式；支持 ZIP / TAR / GZIP / XZ / BZIP2（不含 RAR / 7Z）')
  if (format === 'zip') return visitZip(path, visit, context)
  const input = createReadStream(path)
  try {
    await withArchiveCodec(input, format, true, async stream => {
      if (format === 'gz' || format === 'xz' || format === 'bz2') {
        const limited = stream.pipe(archiveByteLimit())
        // 消费者可能因选中项不匹配而跳过；仍须排空单流，否则编解码管线会因背压挂住。
        const forwardError = (err: Error) => limited.destroy(err)
        stream.on('error', forwardError)
        limited.on('error', () => {})
        try {
          await visit({ name: basename(path).replace(/\.(gz|xz|bz2)$/i, '') || 'data', size: -1, isDir: false }, async () => limited)
          limited.resume()
          await finished(limited)
        } finally { stream.removeListener('error', forwardError); limited.destroy() }
      } else await visitTar(stream, visit, context)
    }, context)
  } finally { input.destroy() }
}

export async function listArchive(path: string) {
  const format = fmArchiveFormat(path)
  if (!format) throw new Error('不支持此归档格式；RAR / 7Z 暂不支持')
  const entries: FmArchiveEntry[] = []
  // 单流本身没有条目目录，也不记录可靠的解压大小；列出合成项即可，不做整流解码。
  if (format === 'gz' || format === 'xz' || format === 'bz2') {
    if (!(await fs.stat(path)).isFile()) throw new Error('归档路径不是普通文件')
    entries.push({ name: basename(path).replace(/\.(gz|xz|bz2)$/i, '') || 'data', size: -1, isDir: false })
  } else await visitArchive(path, async entry => { entries.push(entry) })
  return { format, entries }
}

export async function extractArchive(path: string, destRoot: string, options: FmExtractOptions = {}, context: ArchiveContext = {}): Promise<number> {
  validateExtractOptions(options)
  const root = resolve(destRoot)
  if (resolve(path) === root) throw new Error('不能覆盖压缩包自身')
  let written = 0, remaining = MAX_ARCHIVE_BYTES
  context.log?.(`读取归档：${path}`)
  if (options.files) context.log?.(`选择 ${options.files.length} 项：${options.files.join('、')}`)
  if (options.stripPrefix) context.log?.(`移除包内前缀：${options.stripPrefix}`)
  await visitArchive(path, async (entry, content) => {
    context.signal?.throwIfAborted()
    const name = extractionName(entry.name, options)
    if (!name) return
    const target = resolve(root, name)
    if (target === resolve(path)) throw new Error('归档条目不能覆盖压缩包自身')
    if (entry.isDir) { await ensureArchiveDirectory(target); return }
    if (entry.size > remaining) throw new Error('解压后总量超过 2GB，已中止')
    let bytes = 0
    const output = await openArchiveOutput(root, name)
    context.log?.(`解压：${name}`)
    try {
      const stream = await content()
      await pipeline(stream, archiveByteLimit(remaining, value => { bytes = value }), output, { signal: context.signal })
    } finally { output.destroy() }
    remaining -= bytes
    written++
  }, context)
  if (!written) context.log?.('未找到匹配的文件（空目录不计入文件数）')
  return written
}
