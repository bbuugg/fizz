/** 压缩写入：ZIP / TAR 流式打包，gzip / xz 单流只接受一个普通文件。 */
import { createReadStream, promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pack } from 'tar-stream'
import { ZipFile } from 'yazl'
import type { FmArchiveFormat } from '@fizz/workspace/archive'
import { fmArchiveFormat } from '@fizz/workspace/archive'
import { withArchiveCodec } from './archive-codecs'
import { archiveSources } from './archive-sources'
import type { ArchiveContext } from './archive-paths'

function packSources(paths: string[], to: string, format: FmArchiveFormat, context: ArchiveContext) {
  const zip = format === 'zip' ? new ZipFile() : null
  const tar = zip ? null : pack()
  const stream = zip ? zip.outputStream as Readable : Readable.from(tar!)
  zip?.on('error', err => stream.destroy(err))
  // 构建任务可能在消费者接入之前发现非法源；保留 errored 状态交给 pipeline 处理。
  stream.on('error', () => {})
  const done = (async () => {
    for await (const item of archiveSources(paths, to, context)) {
      const { path, name, stat } = item
      if (zip) {
        if (stat.isDirectory()) zip.addEmptyDirectory(name, { mtime: stat.mtime })
        else zip.addFile(path, name, { mtime: stat.mtime, mode: stat.mode })
      } else {
        const entry = tar!.entry({ name, size: stat.isDirectory() ? 0 : stat.size,
          type: stat.isDirectory() ? 'directory' : 'file', mode: stat.mode & 0o777, mtime: stat.mtime })
        if (stat.isDirectory()) entry.end(undefined)
        else await pipeline(createReadStream(path), entry, { signal: context.signal })
      }
    }
    if (zip) zip.end()
    else tar!.finalize()
  })().catch(err => { stream.destroy(err); throw err })
  // 挂上拒绝处理，避免源校验先于 withArchiveCodec 初始化时出现未处理拒绝。
  void done.catch(() => {})
  return { stream, done }
}

export async function compressArchive(paths: string[], to: string, context: ArchiveContext = {}): Promise<void> {
  const format = fmArchiveFormat(to)
  if (!format || format.endsWith('bz2')) throw new Error('请选择 ZIP / TAR / TAR.GZ / TAR.XZ / GZ / XZ 格式')
  if (!paths.length) throw new Error('没有选中要压缩的文件')
  const single = format === 'gz' || format === 'xz'
  if (single && (paths.length !== 1 || !(await fs.lstat(paths[0])).isFile())) {
    throw new Error('GZ / XZ 单流压缩只接受一个普通文件；文件夹或多项请使用 TAR.GZ / TAR.XZ')
  }
  // 在建立临时输出前先校验目标不能包含在来源里，避免递归把临时文件打进去。
  const sourceCheck = archiveSources(paths, to, { signal: context.signal })
  await sourceCheck.next()
  await sourceCheck.return(undefined)
  await fs.mkdir(dirname(to), { recursive: true })
  const temp = await fs.mkdtemp(join(dirname(to), '.fizz-archive-'))
  const partial = join(temp, 'content')
  const file = await fs.open(partial, 'wx')
  const output = file.createWriteStream()
  const packed = single ? { stream: createReadStream(paths[0]), done: Promise.resolve() } : packSources(paths, to, format, context)
  try {
    await withArchiveCodec(packed.stream, format, false, async stream => {
      await pipeline(stream, output, { signal: context.signal })
    }, context)
    await packed.done
    context.signal?.throwIfAborted()
    // 同目录硬链接原子发布：已有目标绝不覆盖；失败只清理本次临时文件。
    await fs.link(partial, to)
    context.log?.(`压缩完成：${to}`)
  } finally {
    packed.stream.destroy()
    output.destroy()
    await packed.done.catch(() => {})
    await file.close().catch(() => {})
    await fs.rm(temp, { recursive: true, force: true })
  }
}
