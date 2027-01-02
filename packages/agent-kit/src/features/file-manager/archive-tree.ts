/** 包内虚拟目录，不把归档内路径当作宿主机文件路径。 */
import type { FmArchiveEntry } from '@fizz/workspace'
import type { FmExtractOptions } from '@fizz/workspace/archive'
import { t } from '@fizz/i18n'

export interface ArchiveNode extends FmArchiveEntry { path: string }

export function archiveChildren(entries: FmArchiveEntry[], directory: string): ArchiveNode[] {
  const prefix = directory ? `${directory}/` : ''
  const nodes = new Map<string, ArchiveNode>()
  for (const entry of entries) {
    const raw = entry.name.replace(/\\/g, '/')
    if (raw.startsWith('/') || /^[a-z]:/i.test(raw) || raw.split('/').includes('..')) continue
    const path = raw.split('/').filter(p => p && p !== '.').join('/')
    if (!path.startsWith(prefix) || path === directory) continue
    const tail = path.slice(prefix.length)
    if (!tail) continue
    const name = tail.split('/')[0], key = prefix + name
    const isDir = tail.includes('/') || entry.isDir
    const old = nodes.get(key)
    if (!old || isDir) nodes.set(key, { name, path: key, isDir, size: isDir ? 0 : entry.size })
  }
  return [...nodes.values()].sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
}

export type ArchiveScope = 'all' | 'selected' | 'directory'
export function archiveExtraction(scope: ArchiveScope, directory: string, selected: Set<string>): FmExtractOptions {
  if (scope === 'all') return {}
  if (scope === 'directory') {
    if (!directory) throw new Error(t('未选择包内目录'))
    return { files: [directory], stripPrefix: directory }
  }
  if (!selected.size) throw new Error(t('未选择包内文件'))
  return { files: [...selected], ...(directory ? { stripPrefix: directory } : {}) }
}
