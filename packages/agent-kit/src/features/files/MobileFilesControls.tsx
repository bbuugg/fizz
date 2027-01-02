import {
  ClipboardPaste,
  FilePenLine,
  FilePlus2,
  FolderPlus,
  Loader2,
  MoreVertical,
  Upload,
} from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/**
 * 手机文件树行尾的「更多操作」：没有右键，所有条目动作从这颗按钮进。
 */
export function MobileEntryMoreButton({ onOpen }: { onOpen: () => void }) {
  const tr = useT()
  return (
    <IconTip label={tr('更多操作')}>
      <button
        type="button"
        aria-label={tr('更多操作')}
        onClick={(e) => {
          e.stopPropagation()
          onOpen()
        }}
        className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
      >
        <MoreVertical className="size-3.5" />
      </button>
    </IconTip>
  )
}

/**
 * 手机文件树头部的入口：桌面把这些动作放在空白处右键菜单里，手机没有右键，
 * 只能在头部保留新建 / 上传 / 粘贴到根目录。
 *
 * 上传目标沿用 `currentPasteTarget()` 的语义：选中目录 = 传进它、选中文件 = 传进它旁边、
 * 什么都没选 = 右侧当前标签所在目录，全空则回根目录。
 */
export function MobileFilesHeaderActions({
  canUpload,
  uploading,
  uploadTarget,
  clipboardLabel,
  onNewFile,
  onNewDraft,
  onNewFolder,
  onUpload,
  onPasteRoot,
}: {
  canUpload: boolean
  uploading: boolean
  /** 上传目标目录（空串 = 根目录），只用于按钮 title */
  uploadTarget: string
  /** 剪贴板里待粘贴内容的说明；没有剪贴板时为 null */
  clipboardLabel: string | null
  onNewFile: () => void
  onNewDraft?: () => void
  onNewFolder: () => void
  onUpload: () => void
  onPasteRoot: () => void
}) {
  const tr = useT()
  return (
    <>
      <IconTip label={tr('在根目录新建文件')}>
        <Button
          size="icon-sm"
          variant="ghost"
          className="size-7! text-muted-foreground"
          aria-label={tr('在根目录新建文件')}
          onClick={onNewFile}
        >
          <FilePlus2 />
        </Button>
      </IconTip>
      {onNewDraft && (
        <IconTip label={tr('新建临时文件')}>
          <Button
            size="icon-sm"
            variant="ghost"
            className="size-7! text-muted-foreground"
            aria-label={tr('新建临时文件')}
            onClick={onNewDraft}
          >
            <FilePenLine />
          </Button>
        </IconTip>
      )}
      <IconTip label={tr('在根目录新建文件夹')}>
        <Button
          size="icon-sm"
          variant="ghost"
          className="size-7! text-muted-foreground"
          aria-label={tr('在根目录新建文件夹')}
          onClick={onNewFolder}
        >
          <FolderPlus />
        </Button>
      </IconTip>
      {canUpload && (
        <IconTip label={tr('上传文件（到 {dir}）', { dir: uploadTarget || tr('根目录') })}>
          <Button
            size="icon-sm"
            variant="ghost"
            className="size-7! text-muted-foreground"
            aria-label={tr('上传文件')}
            disabled={uploading}
            onClick={onUpload}
          >
            {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
          </Button>
        </IconTip>
      )}
      {clipboardLabel !== null && (
        <IconTip label={tr('粘贴到根目录（剪贴板：{clipboard}）', { clipboard: clipboardLabel })}>
          <Button
            size="icon-sm"
            variant="ghost"
            className="size-7! text-primary"
            aria-label={tr('粘贴到根目录')}
            onClick={onPasteRoot}
          >
            <ClipboardPaste />
          </Button>
        </IconTip>
      )}
    </>
  )
}
