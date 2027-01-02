import type { FileLinkInfo, FileLinkKind, LocalLinkMetadata } from '@fizz/workspace/message-types'

export type InspectLink = (path: string, kind: FileLinkKind) => Promise<FileLinkInfo>
export interface LinkEntry extends LocalLinkMetadata {
  name: string
  path: string
  isDir?: boolean
  type?: 'dir' | 'file'
  isLink?: boolean
  linkInfo?: FileLinkInfo
}

/** 文件系统链接优先，即使它本身叫 foo.lnk；同名目录不当作快捷方式。 */
export function linkKind(entry: LinkEntry): FileLinkKind | undefined {
  if (entry.isLink) return 'symlink'
  if (entry.isDir || entry.type === 'dir') return
  if (/\.lnk$/i.test(entry.name)) return 'lnk'
  if (/\.url$/i.test(entry.name)) return 'url'
}

export const linkStates = {
  ok: '目标可用', missing: '目标不存在', denied: '无法访问链接目标', loop: '循环链接',
  outside: '目标位于工作区外', unknown: '无法解析链接', unverified: '目标未验证'
} satisfies Record<FileLinkInfo['state'], string>

/** 仅供展示和选目录；递归操作仍按 lstat 类型判断。 */
export function isBrowseDirectory(entry: LinkEntry): boolean {
  if (entry.isLink && entry.linkInfo) return entry.linkInfo.state === 'ok' && !!entry.linkInfo.isDir
  return !!entry.isDir || entry.type === 'dir'
}

export function isHardLink(entry: LinkEntry): boolean {
  return !entry.isLink && !entry.isDir && entry.type !== 'dir' && (entry.nlink ?? 0) > 1
}

/** 硬链接不拥有唯一目标：只显示标记，不改变预览、编辑、删除的普通文件语义。 */
export function hasLinkBadge(entry: LinkEntry): boolean {
  return !!linkKind(entry) || isHardLink(entry)
}

export function linkLabel(entry: LinkEntry, info = entry.linkInfo): string {
  if (entry.isLink && entry.junction) return 'Windows 目录联接'
  if (!linkKind(entry) && isHardLink(entry)) return '硬链接'
  switch (linkKind(entry)) {
    case 'lnk': return 'Windows 快捷方式'
    case 'url': return '网络快捷方式'
    default: return (info?.isDir ?? entry.isDir ?? (entry.type === 'dir')) ? '目录符号链接' : '符号链接'
  }
}

/** 两个不同目录相互指向时，单看此链接的真实父目录还看不出环。 */
export function repeatsAncestor(entry: LinkEntry, ancestors: LinkEntry[]): boolean {
  const target = entry.linkInfo?.path
  return !!target && ancestors.some(a => a.path === target || a.linkInfo?.path === target)
}
