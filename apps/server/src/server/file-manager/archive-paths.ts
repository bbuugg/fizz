/** 归档路径与落盘防线：选择匹配按路径段；绝不跟随目标路径上的符号链接。 */
import { constants, promises as fs } from 'node:fs'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import type { FmExtractOptions } from '@fizz/contracts/agent-api'

export const MAX_ARCHIVE_ENTRIES = 100_000
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024
export interface ArchiveContext { signal?: AbortSignal; log?: (line: string) => void }

export function archivePath(name: string): string {
  const path = name.replace(/\\/g, '/')
  if (path.startsWith('/') || path.includes(':') || path.includes('\0') || path.split('/').includes('..')) {
    throw new Error(`压缩包里有不安全路径：${name}`)
  }
  return path.split('/').filter(part => part && part !== '.').join('/')
}

export function extractionName(name: string, options: FmExtractOptions = {}): string | null {
  const path = archivePath(name)
  if (!path) return null
  if (options.files && !options.files.some(file => {
    const selected = archivePath(file)
    return selected && (path === selected || path.startsWith(`${selected}/`))
  })) return null
  const prefix = options.stripPrefix ? archivePath(options.stripPrefix) : ''
  if (!prefix) return path
  if (path === prefix) return null
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : null
}

export function validateExtractOptions(options: FmExtractOptions): void {
  if (options.files !== undefined && (!Array.isArray(options.files) || !options.files.length
    || options.files.length > 10_000 || options.files.some(p => typeof p !== 'string' || !archivePath(p)))) {
    throw new Error('解压选择不能为空或包含非法路径')
  }
  if (options.stripPrefix !== undefined && (typeof options.stripPrefix !== 'string' || !archivePath(options.stripPrefix))) {
    throw new Error('非法包内目录前缀')
  }
}

/** 防止包中的文件经由目标树里原有的链接写到目录外；归档自身的链接不落盘。 */
export async function ensureArchiveDirectory(path: string): Promise<void> {
  const abs = resolve(path), root = parse(abs).root
  let cursor = root
  for (const part of relative(root, abs).split(/[\\/]/).filter(Boolean)) {
    cursor = join(cursor, part)
    await fs.mkdir(cursor).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'EEXIST') throw err })
    const stat = await fs.lstat(cursor)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`解压目标含链接或非目录：${cursor}`)
  }
}

export async function openArchiveOutput(root: string, name: string) {
  const safe = archivePath(name), target = resolve(root, safe)
  const rel = relative(resolve(root), target)
  if (!safe || !rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('非法解压目标')
  await ensureArchiveDirectory(dirname(target))
  const existing = await fs.lstat(target).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
    return null
  })
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink > 1)) {
    throw new Error(`不能覆盖链接或特殊文件：${name}`)
  }
  const file = await fs.open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o644)
  return file.createWriteStream()
}

/** 流式校验实际解压体积，不能只信归档头里的声明值。 */
export function archiveByteLimit(max = MAX_ARCHIVE_BYTES, onBytes?: (bytes: number) => void) {
  let bytes = 0
  return new Transform({ transform(chunk: Buffer, _encoding, done) {
    bytes += chunk.length
    onBytes?.(bytes)
    done(bytes > max ? new Error('解压后总量超过 2GB，已中止') : null, chunk)
  } })
}
