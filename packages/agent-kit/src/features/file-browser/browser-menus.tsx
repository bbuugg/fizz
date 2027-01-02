/**
 * 共享浏览器的右键菜单项（条目 / 空白处 / 回收站）。
 *
 * ⚠️ 这里**不返回 `<ContextMenu>`**：整个内容区只有**一个** Radix 菜单根（见
 * `browser-content.tsx`）。Radix 的 `ContextMenuTrigger` 在子元素 `preventDefault()` 后
 * 会跳过「打开菜单」，所以条目上不许自己包 trigger，也不许在 `onContextMenu` 里
 * preventDefault。
 */
import {
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FilePenLine,
  FilePlus2,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Info,
  ListChecks,
  Pencil,
  RefreshCw,
  RotateCcw,
  Scissors,
  SquareTerminal,
  Trash2
} from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuSeparator
} from '@fizz/ui/context-menu'
import { linkKind } from './file-link'
import { actionLabels, type LinkAction } from './LinkIcon'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { BrowserEntry } from '@fizz/agent-kit/features/file-browser/browser-types'
import { canEditText, kindOf } from '@fizz/agent-kit/features/file-browser/file-kind'

export interface ItemMenuProps {
  entry: BrowserEntry
  /** 这一项动作要作用的路径（右键的那个一定包含；多选时是整批） */
  targets: string[]
  /** 目录进入 / 文件默认动作（预览） */
  onOpen?: () => void
  /** 在终端中打开该目录（文件夹右键） */
  onOpenInTerminal?: () => void
  onPreview?: () => void
  onOpenWith?: () => void
  onEdit?: () => void
  onRename?: () => void
  onCopy?: () => void
  onCut?: () => void
  onPaste?: () => void
  onDownload?: () => void
  onCompress?: () => void
  onExtract?: () => void
  onTrash?: () => void
  onDeleteForever?: () => void
  onLink?: (action: LinkAction) => void
  onProperties?: () => void
  /** 各端额外项（SFTP 的「复制到… / 移动到…」） */
  extra?: React.ReactNode
}

export function ItemMenuItems({
  entry,
  targets,
  onOpen,
  onOpenInTerminal,
  onPreview,
  onOpenWith,
  onEdit,
  onRename,
  onCopy,
  onCut,
  onPaste,
  onDownload,
  onCompress,
  onExtract,
  onTrash,
  onDeleteForever,
  onLink,
  onProperties,
  extra
}: ItemMenuProps): React.JSX.Element {
  const t = useT()
  const kind = kindOf(entry.name, entry.isDir)
  const isArchive = !entry.isDir && kind === 'archive'
  const editable = !entry.isDir && canEditText(entry.name, kind)
  const many = targets.length > 1
  const hasOpenSection = entry.isDir ? Boolean(onOpen) : Boolean(onPreview)
  const hasEditSection = editable && Boolean(onEdit)

  return (
    <>
      {!many && onLink && <>
        <ContextMenuItem onSelect={() => onLink('open')}><FolderOpen />{t(actionLabels.open)}</ContextMenuItem>
        {linkKind(entry) !== 'url' && <ContextMenuItem onSelect={() => onLink('locate')}><FolderInput />{t(actionLabels.locate)}</ContextMenuItem>}
        <ContextMenuItem onSelect={() => onLink('copy')}><Copy />{t(actionLabels.copy)}</ContextMenuItem>
      </>}
      {entry.isDir && onOpen ? (
        <ContextMenuItem onSelect={onOpen}>
          <FolderOpen className="size-3.5" />
          {t('打开')}
        </ContextMenuItem>
      ) : null}
      {entry.isDir && onOpenInTerminal ? (
        <ContextMenuItem onSelect={onOpenInTerminal}>
          <SquareTerminal className="size-3.5" />
          {t('在终端中打开')}
        </ContextMenuItem>
      ) : null}
      {!entry.isDir && onPreview ? (
        <ContextMenuItem onSelect={onPreview}>
          <Eye className="size-3.5" />
          {t('预览')}
        </ContextMenuItem>
      ) : null}
      {!entry.isDir && !many && onOpenWith && <ContextMenuItem onSelect={onOpenWith}>
        <FolderOpen className="size-3.5" />{t('打开方式…')}
      </ContextMenuItem>}
      {hasEditSection ? (
        <ContextMenuItem onSelect={onEdit}>
          <FilePenLine className="size-3.5" />
          {t('编辑')}
        </ContextMenuItem>
      ) : null}
      {hasOpenSection || hasEditSection ? <ContextMenuSeparator /> : null}

      {onRename ? (
        <ContextMenuItem onSelect={onRename} disabled={many}>
          <Pencil className="size-3.5" />
          {t('重命名')}
        </ContextMenuItem>
      ) : null}
      {onCopy ? (
        <ContextMenuItem onSelect={onCopy}>
          <Copy className="size-3.5" />
          {many ? t('复制 {count} 项', { count: targets.length }) : t('复制')}
        </ContextMenuItem>
      ) : null}
      {onCut ? (
        <ContextMenuItem onSelect={onCut}>
          <Scissors className="size-3.5" />
          {many ? t('剪切 {count} 项', { count: targets.length }) : t('剪切')}
        </ContextMenuItem>
      ) : null}
      {onPaste ? (
        <ContextMenuItem onSelect={onPaste}>
          <ClipboardPaste className="size-3.5" />
          {t('粘贴到当前目录')}
        </ContextMenuItem>
      ) : null}
      {extra}

      <ContextMenuSeparator />
      {onDownload ? (
        <ContextMenuItem onSelect={onDownload}>
          <Download className="size-3.5" />
          {many ? t('下载 {count} 项', { count: targets.length }) : t('下载')}
        </ContextMenuItem>
      ) : null}
      {onCompress ? (
        <ContextMenuItem onSelect={onCompress}>
          <FileArchive className="size-3.5" />
          {t('压缩选中项')}
        </ContextMenuItem>
      ) : null}
      {isArchive && onExtract ? (
        <ContextMenuItem onSelect={onExtract}>
          <FolderInput className="size-3.5" />
          {t('解压到…')}
        </ContextMenuItem>
      ) : null}

      <ContextMenuSeparator />
      {onProperties ? (
        <ContextMenuItem onSelect={onProperties} disabled={many}>
          <Info className="size-3.5" />
          {t('属性')}
        </ContextMenuItem>
      ) : null}
      {onTrash ? (
        <ContextMenuItem onSelect={onTrash} className="text-destructive">
          <Trash2 className="size-3.5" />
          {many ? t('把 {count} 项移到回收站', { count: targets.length }) : t('移到回收站')}
        </ContextMenuItem>
      ) : null}
      {onDeleteForever ? (
        <ContextMenuItem onSelect={onDeleteForever} className="text-destructive">
          <Trash2 className="size-3.5" />
          {onTrash
            ? many
              ? t('彻底删除 {count} 项…', { count: targets.length })
              : t('彻底删除…')
            : many
              ? t('删除 {count} 项…', { count: targets.length })
              : onLink ? t('删除链接…') : t('删除…')}
        </ContextMenuItem>
      ) : null}
    </>
  )
}

export interface BlankMenuProps {
  path: string
  showHidden: boolean
  hasClipboard: boolean
  clipboardCount: number
  onOpenInTerminal?: () => void
  onNewDraft?: () => void
  onNewFile?: () => void
  onNewDir?: () => void
  onPaste?: () => void
  onRefresh: () => void
  onSelectAll: () => void
  onToggleHidden: () => void
}

/** 空白处右键：都是「对当前目录做什么」 */
export function BlankMenuItems({
  path,
  showHidden,
  hasClipboard,
  clipboardCount,
  onOpenInTerminal,
  onNewDraft,
  onNewFile,
  onNewDir,
  onPaste,
  onRefresh,
  onSelectAll,
  onToggleHidden
}: BlankMenuProps): React.JSX.Element {
  const t = useT()
  const hasCreate = Boolean(onNewDir || onNewFile || onNewDraft)
  return (
    <>
      {onNewDir ? (
        <ContextMenuItem onSelect={onNewDir}>
          <FolderPlus className="size-3.5" />
          {t('新建文件夹')}
        </ContextMenuItem>
      ) : null}
      {onNewFile ? (
        <ContextMenuItem onSelect={onNewFile}>
          <FilePlus2 className="size-3.5" />
          {t('新建文件')}
        </ContextMenuItem>
      ) : null}
      {onNewDraft ? (
        <ContextMenuItem onSelect={onNewDraft}>
          <FilePenLine className="size-3.5" />
          {t('新建临时文件')}
        </ContextMenuItem>
      ) : null}
      {onPaste ? (
        <ContextMenuItem onSelect={onPaste} disabled={!hasClipboard}>
          <ClipboardPaste className="size-3.5" />
          {clipboardCount ? t('粘贴 {count} 项', { count: clipboardCount }) : t('粘贴')}
        </ContextMenuItem>
      ) : null}
      {hasCreate || onPaste ? <ContextMenuSeparator /> : null}
      {onOpenInTerminal ? (
        <ContextMenuItem onSelect={onOpenInTerminal}>
          <SquareTerminal className="size-3.5" />
          {t('在终端中打开')}
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem onSelect={onRefresh}>
        <RefreshCw className="size-3.5" />
        {t('刷新')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={onSelectAll}>
        <ListChecks className="size-3.5" />
        {t('全选')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={onToggleHidden}>
        {showHidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        {showHidden ? t('不显示隐藏文件') : t('显示隐藏文件')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem disabled className="font-mono text-[10px] text-muted-foreground">
        <span className="max-w-52 truncate" title={path}>
          {path}
        </span>
      </ContextMenuItem>
    </>
  )
}

/** 回收站条目 / 空白处的共用动作（还原、彻底删除） */
export function TrashMenuItems({
  count,
  onRestore,
  onDelete
}: {
  count: number
  onRestore: () => void
  onDelete: () => void
}): React.JSX.Element {
  const t = useT()
  return (
    <>
      <ContextMenuItem onSelect={onRestore}>
        <RotateCcw className="size-3.5" />
        {count > 1 ? t('还原 {count} 项', { count }) : t('还原')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={onDelete} className="text-destructive">
        <Trash2 className="size-3.5" />
        {count > 1 ? t('彻底删除 {count} 项…', { count }) : t('彻底删除…')}
      </ContextMenuItem>
    </>
  )
}
