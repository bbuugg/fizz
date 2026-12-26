/**
 * 共享浏览器的行/磁贴与两个小原语（图标按钮、分组细线）。
 *
 * 网格与列表的样式、缩略图策略、选中/落点/拖拽态全部只在这里改 —— 本地与 SFTP 不再
 * 各画一套。
 */
import { useEffect, useRef, useState } from 'react'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  formatSize,
  formatTime,
  iconOf,
  type FileKind
} from '@fizz/agent-kit/features/file-browser/file-kind'
import { LinkIcon } from './LinkIcon'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { hasLinkBadge, isBrowseDirectory, linkLabel, type InspectLink, type LinkEntry } from './file-link'
import { formatMode } from '@fizz/agent-kit/features/file-browser/file-mode'

/** 图标按钮（工具栏 / 操作栏）：`label` 兼作无障碍标签，省一层 Tooltip */
export function ToolButton({
  icon,
  label,
  onClick,
  disabled,
  active,
  danger
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
  active?: boolean
  /** 破坏性动作（删除 / 彻底删除）：悬停转红 */
  danger?: boolean
}): React.JSX.Element {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        'size-7 shrink-0 p-0',
        active && 'text-primary',
        danger && 'text-destructive hover:bg-destructive/10 hover:text-destructive'
      )}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </Button>
  )
}

/** 操作栏里的分组细线 */
export function ActionDivider(): React.JSX.Element {
  return <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
}

/** 图片缩略图缓存（`sourceKey:path → objectURL`），cap 100，超了从最老的 revoke */
const thumbCache = new Map<string, string>()
const THUMB_CACHE_MAX = 100

/** 超过这个大小的图片不做缩略图（拉全图只为画 40px 太亏） */
const THUMB_MAX_BYTES = 8 * 1024 * 1024

function cacheThumb(key: string, url: string): void {
  thumbCache.set(key, url)
  if (thumbCache.size <= THUMB_CACHE_MAX) return
  const oldest = thumbCache.keys().next().value
  if (oldest) {
    const old = thumbCache.get(oldest)
    if (old) URL.revokeObjectURL(old)
    thumbCache.delete(oldest)
  }
}

/**
 * 取一张图片的缩略图 URL（命中缓存就直接用）。
 *
 * 只有数据源提供 `mediaUrl` 且是**图片**且体积不大时才拉：目录里几百张图同时拉全图会把
 * 内网带宽与渲染进程内存一起打满。**缓存条目自己不能 revoke** —— revoke 了下次进来的
 * 同一张图会变成裂图；淘汰交给 `cacheThumb` 统一做。
 */
function useThumbnail(
  cacheKey: string,
  path: string,
  enabled: boolean,
  mediaUrl?: (path: string) => Promise<string>
): string | null {
  const [url, setUrl] = useState<string | null>(() => thumbCache.get(cacheKey) ?? null)
  const mediaRef = useRef(mediaUrl)
  mediaRef.current = mediaUrl

  useEffect(() => {
    setUrl(thumbCache.get(cacheKey) ?? null)
    const fetchUrl = mediaRef.current
    if (!enabled || !fetchUrl) return
    let cancelled = false
    void fetchUrl(path)
      .then((next) => {
        if (cancelled || !next) return
        cacheThumb(cacheKey, next)
        setUrl(next)
      })
      .catch(() => {
        /* 缩略图失败就退回类型图标，不要弹错 —— 用户没主动要求看它 */
      })
    return () => {
      cancelled = true
    }
  }, [cacheKey, path, enabled])

  return url
}

export interface TileProps {
  entry?: LinkEntry
  inspect?: InspectLink
  /** 条目绝对路径 */
  id: string
  name: string
  kind: FileKind
  size: number
  selected: boolean
  dropActive?: boolean
  dragging?: boolean
  onOpen: () => void
  onSelect: (event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => void
  /** 缩略图（数据源没有 mediaUrl 时不传） */
  mediaUrl?: (path: string) => Promise<string>
  /** 缓存命名空间（本地 / SFTP 各一份，避免路径撞车） */
  cachePrefix?: string
  /** POSIX 权限位（只有列表视图会画；没有就不显示权限列） */
  mode?: number
  /** 符号链接（权限列的类型字符兜底） */
  isLink?: boolean
}

/** 网格视图里的一块磁贴（图片走缩略图，其余走类型图标） */
export function GridTile({
  entry, inspect,
  id,
  name,
  kind,
  size,
  selected,
  dropActive,
  dragging,
  onOpen,
  onSelect,
  mediaUrl,
  cachePrefix = ''
}: TileProps): React.JSX.Element {
  const { Icon, className } = iconOf(kind, entry ? isBrowseDirectory(entry) : kind === 'dir')
  const thumb = useThumbnail(
    `${cachePrefix}${id}`,
    id,
    !entry?.isLink && kind === 'image' && size > 0 && size < THUMB_MAX_BYTES,
    mediaUrl
  )
  return (
    <button
      type="button"
      data-fb-id=""
      data-fb-path={id}
      className={cn(
        'group flex w-full min-w-0 flex-col items-center gap-1.5 rounded-md px-2 py-2.5 text-center outline-none',
        selected ? 'bg-primary/15 ring-1 ring-primary/40' : 'hover:bg-secondary/70',
        dragging && 'opacity-50',
        dropActive && 'bg-primary/20 ring-2 ring-primary'
      )}
      onClick={(e) => onSelect(e)}
      onDoubleClick={onOpen}
      title={name}
    >
      <LinkIcon entry={entry} inspect={inspect} large>
      {thumb ? (
        <img
          src={thumb}
          alt=""
          className="size-10 shrink-0 rounded object-cover"
          onError={(e) => {
            e.currentTarget.style.display = 'none'
          }}
        />
      ) : (
        <Icon className={cn('size-10 shrink-0', className)} strokeWidth={1.5} />
      )}
      </LinkIcon>
      <span className="line-clamp-2 w-full text-xs leading-snug break-all">{name}</span>
    </button>
  )
}

/** 列表视图的一行 */
export function ListRow({
  entry, inspect,
  id,
  name,
  kind,
  size,
  mtime,
  mode,
  isLink,
  showMode,
  selected,
  dropActive,
  dragging,
  onOpen,
  onSelect,
  onCheck
}: TileProps & {
  mtime: number
  onCheck: () => void
  /** 这一批条目有权限位（没有就不画整列，避免本地文件管理器多出一列空占位） */
  showMode?: boolean
}): React.JSX.Element {
  const t = useT()
  const directory = entry ? isBrowseDirectory(entry) : kind === 'dir'
  const { Icon, className } = iconOf(kind, directory)
  return (
    <div
      data-fb-id=""
      data-fb-path={id}
      className={cn(
        'group flex cursor-pointer items-center gap-3 px-3 py-1.5',
        selected ? 'bg-primary/10' : 'hover:bg-secondary/60',
        dragging && 'opacity-50',
        dropActive && 'bg-primary/20 ring-1 ring-inset ring-primary'
      )}
      onClick={(e) => onSelect(e)}
      onDoubleClick={onOpen}
    >
      <Checkbox
        className="shrink-0"
        checked={selected}
        onClick={(e) => e.stopPropagation()}
        onCheckedChange={onCheck}
      />
      <LinkIcon entry={entry} inspect={inspect}><Icon className={cn('size-4 shrink-0', className)} /></LinkIcon>
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      {entry && hasLinkBadge(entry) && (
        <span className="hidden shrink-0 text-xs text-muted-foreground @xl/file-browser:block">
          {t(linkLabel(entry))}
        </span>
      )}
      {showMode ? (
        <span
          className="hidden w-24 shrink-0 font-mono text-[11px] text-muted-foreground @md/file-browser:block"
          title={mode != null ? formatMode(mode, kind === 'dir', isLink) : undefined}
        >
          {mode != null ? formatMode(mode, kind === 'dir', isLink) : '-'}
        </span>
      ) : null}
      <span className="w-20 shrink-0 text-right font-mono text-xs text-muted-foreground">
        {directory ? '-' : formatSize(size)}
      </span>
      <span className="hidden w-32 shrink-0 text-xs text-muted-foreground @xl/file-browser:block">
        {formatTime(mtime)}
      </span>
    </div>
  )
}
