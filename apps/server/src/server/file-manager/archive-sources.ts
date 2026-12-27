/** 打包源遍历：保留隐藏文件，跳过链接，限制数量与实际源体积，不允许输出落进源目录。 */
import { promises as fs, type Stats } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { MAX_ARCHIVE_BYTES, MAX_ARCHIVE_ENTRIES, type ArchiveContext } from './archive-paths'

export async function* archiveSources(paths: string[], output: string, context: ArchiveContext = {}) {
  let entries = 0, bytes = 0
  const names = new Set<string>()
  const destination = resolve(output)
  for (const path of paths) {
    const source = resolve(path), rel = relative(source, destination)
    if (!rel || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) {
      throw new Error('压缩包不能保存在所选文件或目录内部')
    }
  }
  async function* walk(path: string, name: string): AsyncGenerator<{ path: string; name: string; stat: Stats }> {
    context.signal?.throwIfAborted()
    const stat = await fs.lstat(path)
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
      context.log?.(`跳过链接或特殊文件：${path}`)
      return
    }
    if (names.has(name)) throw new Error(`压缩来源有同名条目：${name}`)
    names.add(name)
    if (++entries > MAX_ARCHIVE_ENTRIES) throw new Error('压缩来源条目过多')
    bytes += stat.isFile() ? stat.size : 0
    if (bytes > MAX_ARCHIVE_BYTES) throw new Error('压缩来源总量超过 2GB')
    context.log?.(`打包：${name}`)
    yield { path, name, stat }
    if (stat.isDirectory()) {
      const dir = await fs.opendir(path)
      for await (const entry of dir) yield* walk(join(path, entry.name), `${name}/${entry.name}`)
    }
  }
  for (const path of paths) yield* walk(resolve(path), basename(path))
}
