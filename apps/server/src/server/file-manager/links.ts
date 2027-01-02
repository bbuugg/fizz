import type { Stats } from 'node:fs'
import type { LocalLinkMetadata } from '@fizz/workspace/message-types'
import { junctionMetadata } from './junction'
import path from 'node:path'
import type { FileLinkInfo, FileLinkKind } from '@fizz/workspace/message-types'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'

/** 只使用条目本身的 lstat，不把目录固有的链接计数或软链目标误报成硬链接。 */
export function localLinkMetadata(file: string, stat: Pick<Stats, 'nlink' | 'isFile' | 'isSymbolicLink'>): LocalLinkMetadata | Promise<LocalLinkMetadata> {
  if (stat.isSymbolicLink()) return junctionMetadata(file)
  return stat.nlink > 1 && stat.isFile() ? { nlink: stat.nlink } : {}
}

function terminated(buf: Buffer, start: number, end: number, wide: boolean) {
  for (let p = start; p < end; p += wide ? 2 : 1) {
    if (buf[p] === 0 && (!wide || (p + 1 < end && buf[p + 1] === 0))) {
      const value = buf.toString(wide ? 'utf16le' : 'utf8', start, p)
      return value.includes('\ufffd') ? undefined : value
    }
  }
}

/** CommonNetworkRelativeLink 的偏移相对自身，不能跨过该结构读取后面的字符串。 */
function networkName(buf: Buffer, start: number, end: number) {
  if (start + 20 > end) return
  const limit = start + buf.readUInt32LE(start)
  if (limit > end || limit < start + 20) return
  const ansi = buf.readUInt32LE(start + 8)
  const wide = ansi > 20
  if (wide && limit < start + 28) return
  const offset = wide ? buf.readUInt32LE(start + 20) : ansi
  if (offset < (wide ? 28 : 20)) return
  const name = terminated(buf, start + offset, limit, wide)
  if (name?.startsWith('\\\\')) return name
}

/** 只展示独立 RootFolder 的 CLSID，不解析任意 PIDL，也不调用 Shell。 */
function shellRoot(buf: Buffer, end: number) {
  if (end !== 100 || buf.readUInt16LE(78) !== 20 || buf[80] !== 0x1f || buf.readUInt16LE(98) !== 0) return
  const le = (start: number, length: number) => Buffer.from(buf.subarray(start, start + length)).reverse().toString('hex')
  return `::{${le(82, 4)}-${le(86, 2)}-${le(88, 2)}-${buf.toString('hex', 90, 92)}-${buf.toString('hex', 92, 98)}}`
}

/** MS-SHLLINK：仅提取目标。绝不执行命令、展开环境变量或加载图标。 */
export function shortcutTarget(buf: Buffer, kind: 'lnk' | 'url'): string | undefined {
  if (kind === 'url') {
    const text = buf.toString(buf[0] === 255 && buf[1] === 254 ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '')
    const section = /^\[InternetShortcut\][ \t]*\r?\n([^[]*)/im.exec(text)?.[1]
    const url = section && /^URL[ \t]*=[ \t]*(https?:\/\/[^\s]+)[ \t]*\r?$/im.exec(section)?.[1]
    return url && URL.canParse(url) ? url : undefined
  }
  if (buf.length < 76 || buf.readUInt32LE() !== 76 || buf.toString('hex', 4, 20) !== '0114020000000000c000000000000046') return
  const flags = buf.readUInt32LE(20)
  let i = 76
  let fallback: string | undefined
  if (flags & 1) {
    if (i + 2 > buf.length) return
    i += 2 + buf.readUInt16LE(i)
    if (i > buf.length) return
    fallback = shellRoot(buf, i)
  }
  if (flags & 2) {
    if (i + 28 > buf.length) return
    const end = i + buf.readUInt32LE(i)
    const header = buf.readUInt32LE(i + 4)
    if (header < 28 || end > buf.length || i + header > end) return
    const field = (ansi: number, unicode: number) => {
      const wide = header >= 36 && buf.readUInt32LE(i + unicode) !== 0
      const offset = buf.readUInt32LE(i + (wide ? unicode : ansi))
      if (offset < header || i + offset >= end) return
      return terminated(buf, i + offset, end, wide)
    }
    const infoFlags = buf.readUInt32LE(i + 8)
    if (infoFlags & 1) {
      const base = field(16, 28)
      const suffix = field(24, 32)
      if (base && suffix !== undefined) return base + suffix
    }
    if (infoFlags & 2) {
      const offset = buf.readUInt32LE(i + 20)
      const share = offset >= header && networkName(buf, i + offset, end)
      const suffix = field(24, 32)
      if (!share || suffix === undefined) return
      return suffix ? `${share.replace(/\\+$/, '')}\\${suffix.replace(/^\\+/, '')}` : share
    }
    i = end
  }
  const wide = !!(flags & 128)
  for (const bit of [4, 8, 16, 32, 64]) {
    if (!(flags & bit)) continue
    if (i + 2 > buf.length) return
    const end = i + 2 + buf.readUInt16LE(i) * (wide ? 2 : 1)
    if (end > buf.length) return
    if (bit === 8) {
      const value = buf.toString(wide ? 'utf16le' : 'utf8', i + 2, end)
      if (/[\0\ufffd]/.test(value)) return
      if (!(flags & 0x200)) return value
      fallback = value
    }
    i = end
  }
  if (flags & 0x200) {
    while (i + 8 <= buf.length) {
      const size = buf.readUInt32LE(i)
      if (size < 8 || i + size > buf.length) break
      if (size === 788 && buf.readUInt32LE(i + 4) === 0xa0000001) {
        return terminated(buf, i + 268, i + size, true) || terminated(buf, i + 8, i + 268, false) || fallback
      }
      i += size
    }
  }
  return fallback
}

export function linkFailure(error: unknown): FileLinkInfo['state'] {
  const cause = error instanceof Error ? error.cause ?? error : error
  switch ((cause as { code?: string | number } | undefined)?.code) {
    case 2: case 'ENOENT': case 'ENOTDIR': return 'missing'
    case 3: case 'EACCES': case 'EPERM': return 'denied'
    case 'ELOOP': return 'loop'
    default: return 'unknown'
  }
}

type LinkScope = { root: string; parent: string }

/** 同一目录里的所有链接复用根和父目录的真实路径，避免 SFTP 逐个重复查询。 */
export function directoryLinks(b: WorkspaceBackend, dir: string) {
  let scope: Promise<LinkScope> | undefined
  return (file: string) => {
    if (!b.realpath) return Promise.resolve<FileLinkInfo>({ state: 'unknown' })
    if (!scope) {
      const root = b.realpath(b.root)
      scope = Promise.all([root, b.root === dir ? root : b.realpath(dir)]).then(([root, parent]) => ({ root, parent }))
    }
    return inspectLink(b, file, 'symlink', true, scope)
  }
}

/** 工作区边界按真实根目录计算。远端路径只按 POSIX 处理，绝不向本机查找远端快捷方式的目标。 */
export async function inspectLink(b: WorkspaceBackend, file: string, kind: FileLinkKind, scoped: boolean, scope?: Promise<LinkScope>): Promise<FileLinkInfo> {
  const p = b.kind === 'remote' ? path.posix : path
  const inside = (root: string, dest: string) => {
    const rel = p.relative(root, dest)
    return !p.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${p.sep}`)
  }
  let target: string | undefined
  if (!b.realpath) return { state: 'unknown' }
  let checkedParent = !scoped
  try {
    const cached = await scope
    const root = cached?.root ?? (scoped ? await b.realpath(b.root) : '')
    const parent = cached?.parent ?? (scoped || kind === 'lnk' ? await b.realpath(b.dirname(file)) : '')
    if (scoped && !inside(root, parent)) return { state: 'outside' }
    checkedParent = true
    let dest = await b.realpath(file)
    if (scoped && !inside(root, dest)) return { state: 'outside' }
    if (kind !== 'symlink') {
      if (!file.toLowerCase().endsWith(`.${kind}`)) return { state: 'unknown' }
      const maxBytes = 256 * 1024
      const stat = await b.stat(dest)
      if (stat?.type !== 'file' || stat.size > maxBytes) return { state: 'unknown' }
      target = shortcutTarget(await b.readFile(dest, { maxBytes }), kind)
      if (!target) return { state: 'unknown' }
      if (kind === 'url' || target.startsWith('::{') || /^[\\/]/.test(target) || /%[^%]+%/.test(target)) return { target, state: 'unverified' }
      if (/^[a-z]:/i.test(target) && (p.sep !== '\\' || !p.isAbsolute(target))) return { target, state: 'unverified' }
      const candidate = p.resolve(parent, target.replaceAll('\\', p.sep))
      if (scoped && !inside(root, candidate)) return { state: 'outside' }
      dest = await b.realpath(candidate)
      if (scoped && !inside(root, dest)) return { state: 'outside' }
    }
    target = dest
    const st = await b.stat(dest)
    if (!st || (st.type !== 'dir' && st.type !== 'file')) return { state: 'unknown', target }
    if (scoped && st.type === 'dir' && inside(dest, parent)) return { state: 'loop', target }
    return { state: 'ok', target, path: scoped ? p.relative(root, dest).split(p.sep).join('/') : dest, isDir: st.type === 'dir', size: st.size }
  } catch (err) {
    if (kind === 'symlink' && checkedParent) target = await b.readlink?.(file).catch(() => undefined)
    return { state: linkFailure(err), target }
  }
}

export function requestedLink(url: URL): FileLinkKind | undefined {
  const kind = url.searchParams.get('link')
  return kind === 'lnk' || kind === 'url' || kind === 'symlink' ? kind : undefined
}
