/**
 * 共享文件浏览器：工具栏 + 操作栏 + 内容区 + 底部进度 + 通用弹窗。
 *
 * 本地文件管理器与 SFTP 面板都渲染这一个组件，差别只剩：
 * - `browser` 背后的 `BrowserSource`（I/O）；
 * - 少量额外入口（远程下载 / 回收站 / 跳转路径 / 复制到…）；
 * - 文件的「打开」动作（由各端接入预览弹窗）。
 *
 * 通用弹窗（新建 / 改名 / 删除确认 / 属性 / 压缩 / 解压 / 远程下载）也在这里，避免两个
 * 面板各写一套文案与按钮。
 */
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { OpenWithDialog } from '@fizz/agent-kit/features/files/OpenWithDialog'
import { matchingFileOpeners, useFileOpeners } from '@fizz/agent-kit/shared/lib/file-openers'
import { useId, useMemo, useRef, useState } from 'react'
import { Checkbox } from '@fizz/ui/checkbox'
import { Label } from '@fizz/ui/label'
import {
  ClipboardPaste,
  Copy,
  Download,
  FileArchive,
  FolderInput,
  Globe,
  Info,
  ListOrdered,
  Pencil,
  Scissors,
  Trash2,
  X
} from 'lucide-react'
import { DropdownMenuItem } from '@fizz/ui/dropdown-menu'
import {
  CompressDialog,
  ConfirmDialog,
  DownloadUrlDialog,
  ExtractDialog,
  NameDialog,
  PropertiesDialog
} from '@fizz/agent-kit/features/file-browser/browser-dialogs'
import { BrowserContent } from '@fizz/agent-kit/features/file-browser/browser-content'
import { BlankMenuItems, ItemMenuItems } from '@fizz/agent-kit/features/file-browser/browser-menus'
import { BrowserProgress } from '@fizz/agent-kit/features/file-browser/browser-progress'
import {
  BrowserSelectionBar,
  type BrowserAction
} from '@fizz/agent-kit/features/file-browser/browser-selection-bar'
import { BrowserToolbar } from '@fizz/agent-kit/features/file-browser/browser-toolbar'
import { canEditText, kindOf } from '@fizz/agent-kit/features/file-browser/file-kind'
import type {
  BrowserEntry,
  BrowserRemoveMode
} from '@fizz/agent-kit/features/file-browser/browser-types'
import type { FileBrowserController } from '@fizz/agent-kit/features/file-browser/use-file-browser'
import { useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { LinkDetails, runLinkAction, type LinkAction } from './LinkIcon'
import { linkKind } from './file-link'
import { dirOf, nameOf } from './paths'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export interface FileBrowserProps {
  browser: FileBrowserController
  title?: React.ReactNode
  loadingText?: string
  /** 双击文件（预览） */
  onOpenFile?: (entry: BrowserEntry, opener?: PluginFileOpenerView) => void
  /** 右键「编辑」 */
  onEdit?: (entry: BrowserEntry) => void
  /** 目录右键 / 空白处的「在终端中打开」：传该目录的绝对路径 */
  onOpenInTerminal?: (dirPath: string) => void
  /** 新建临时文件：不先创建空文件，直接进编辑器，保存时再选位置和名字 */
  onNewDraft?: () => void
  /** 上传下拉里的额外项（本地：远程下载由组件自己加；这里给其它） */
  uploadMenuExtra?: React.ReactNode
  /** 常用位置下拉底部额外项（本地：回收站） */
  placesMenuExtra?: React.ReactNode
  /** 工具栏末尾的额外入口（SFTP：跳转路径） */
  toolbarExtra?: React.ReactNode
  /** 条目菜单额外项（SFTP：复制到… / 移动到…） */
  extraItemMenu?: (entry: BrowserEntry, targets: string[]) => React.ReactNode
  /** 上传入口禁用（SFTP 连接中 / 已有上传在跑） */
  uploadDisabled?: boolean
}

type NameDialogState =
  | null
  | { kind: 'new-file' | 'new-dir' | 'batch-rename' }
  | { kind: 'rename'; entry: BrowserEntry }

type ConfirmState = null | { mode: BrowserRemoveMode; paths: string[] }

export function FileBrowser({
  browser,
  title,
  loadingText,
  onOpenFile,
  onEdit,
  onOpenInTerminal,
  onNewDraft,
  uploadMenuExtra,
  placesMenuExtra,
  toolbarExtra,
  extraItemMenu,
  uploadDisabled
}: FileBrowserProps): React.JSX.Element {
  const { source, entries, selected } = browser
  const fileOpeners = useFileOpeners()
  const confirmDownload = useConfirm()
  const t = useT()
  const selectedEntries = useMemo(
    () => entries.filter((entry) => selected.has(entry.path)),
    [entries, selected]
  )
  const singleEntry = selectedEntries.length === 1 ? selectedEntries[0] : null
  const count = selectedEntries.length
  const canTrash = source.canTrash === true
  const permanentId = useId()

  const [openWithEntry, setOpenWithEntry] = useState<{ entry: BrowserEntry; sourceKey: string } | null>(null)
  const [nameDialog, setNameDialog] = useState<NameDialogState>(null)
  const [confirm, setConfirm] = useState<ConfirmState>(null)
  const [propsEntry, setPropsEntry] = useState<BrowserEntry | null>(null)
  const [compressOpen, setCompressOpen] = useState(false)
  const [extractEntry, setExtractEntry] = useState<BrowserEntry | null>(null)
  const [downloadUrlOpen, setDownloadUrlOpen] = useState(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dirInputRef = useRef<HTMLInputElement | null>(null)
  const pickFiles = (): void => fileInputRef.current?.click()
  const pickDir = (): void => dirInputRef.current?.click()

  const entriesOf = (paths: string[]): BrowserEntry[] =>
    paths
      .map((path) => entries.find((entry) => entry.path === path))
      .filter((entry): entry is BrowserEntry => entry !== undefined)

  const toTrash = confirm?.mode === 'trash'
  const deletingLink = confirm?.paths.length === 1 && entriesOf(confirm.paths).some(e => !!linkKind(e))
  const runLink = (entry: BrowserEntry, action: LinkAction) => {
    if (!source.inspectLink) return
    void runLinkAction(entry, source.inspectLink, action, (info, locate) => {
      setPropsEntry(null)
      if (locate || info.isDir) void browser.navigateTo(locate ? dirOf(info.path) : info.path)
      else onOpenFile?.({ path: info.path, name: nameOf(info.path), isDir: false, size: info.size ?? 0, mtime: 0 })
    }, t)
  }
  const requestDelete = (paths: string[], permanent = false): void => {
    if (source.remove) setConfirm({ mode: canTrash && !permanent ? 'trash' : 'permanent', paths })
  }
  const requestDownload = async (items: BrowserEntry[]): Promise<void> => {
    if (items.some((item) => item.isDir)) {
      const accepted = await confirmDownload({
        title: t('下载包含隐藏文件的目录？'),
        description: t('目录下载会包含其中的隐藏文件，不应用 .gitignore 过滤，可能包含 .env、密钥、Git 历史和缓存。请确认后再下载或分享。'),
        confirmLabel: t('确认下载'),
      })
      if (!accepted) return
    }
    await browser.download(items)
  }

  // ---------------- 菜单 ----------------

  const renderEntryMenu = (entry: BrowserEntry, targets: string[]): React.ReactNode => (
    <ItemMenuItems
      entry={entry}
      targets={targets}
      onOpen={entry.isDir && !entry.isLink ? () => void browser.navigateTo(entry.path) : undefined}
      onOpenInTerminal={
        entry.isDir && targets.length === 1 && onOpenInTerminal
          ? () => onOpenInTerminal(entry.path)
          : undefined
      }
      onOpenWith={!entry.isDir && !linkKind(entry) && onOpenFile && matchingFileOpeners(entry.name, fileOpeners).some(o => o.preview)
        ? () => setOpenWithEntry({ entry, sourceKey: source.key }) : undefined}
      onPreview={
        !entry.isDir && !linkKind(entry) && onOpenFile ? () => onOpenFile(entry) : undefined
      }
      onEdit={
        !entry.isDir && !linkKind(entry) && onEdit && canEditText(entry.name, kindOf(entry.name, false))
          ? () => onEdit(entry)
          : undefined
      }
      onRename={source.rename ? () => setNameDialog({ kind: 'rename', entry }) : undefined}
      onCopy={
        source.copy && source.move ? () => browser.copySelection(targets) : undefined
      }
      onCut={source.copy && source.move ? () => browser.cutSelection(targets) : undefined}
      onPaste={source.copy && source.move ? () => void browser.paste() : undefined}
      onDownload={source.download ? () => void requestDownload(entriesOf(targets)) : undefined}
      onCompress={
        source.compress
          ? () => {
              if (targets.length > 1) browser.setSelected(new Set(targets))
              setCompressOpen(true)
            }
          : undefined
      }
      onExtract={
        !entry.isDir && !entry.isLink && kindOf(entry.name, false) === 'archive' && source.extract
          ? () => setExtractEntry(entry)
          : undefined
      }
      onTrash={canTrash ? () => requestDelete(targets) : undefined}
      onDeleteForever={source.remove ? () => requestDelete(targets, true) : undefined}
      onLink={source.inspectLink && linkKind(entry) ? action => runLink(entry, action) : undefined}
      onProperties={() => setPropsEntry(entry)}
      extra={extraItemMenu?.(entry, targets)}
    />
  )

  const renderBlankMenu = (): React.ReactNode => (
    <BlankMenuItems
      path={browser.path}
      showHidden={browser.showHidden}
      hasClipboard={!!browser.clipboard}
      clipboardCount={browser.clipboard?.paths.length ?? 0}
      onOpenInTerminal={onOpenInTerminal ? () => onOpenInTerminal(browser.path) : undefined}
      onNewDraft={onNewDraft}
      onNewDir={source.mkdir ? () => setNameDialog({ kind: 'new-dir' }) : undefined}
      onNewFile={source.createFile ? () => setNameDialog({ kind: 'new-file' }) : undefined}
      onPaste={source.copy && source.move ? () => void browser.paste() : undefined}
      onRefresh={() => browser.reload()}
      onSelectAll={browser.selectAll}
      onToggleHidden={() => browser.setShowHidden(!browser.showHidden)}
    />
  )

  // ---------------- 操作栏 ----------------

  const actions: BrowserAction[] = []
  if (source.download) {
    actions.push({
      key: 'download',
      icon: <Download className="size-3.5" />,
      label: '下载选中项',
      disabled: !count,
      onClick: () => void requestDownload(selectedEntries)
    })
  }
  if (source.copy && source.move) {
    actions.push(
      {
        key: 'copy',
        icon: <Copy className="size-3.5" />,
        label: '复制',
        disabled: !count,
        dividerBefore: actions.length > 0,
        onClick: () => browser.copySelection(selectedEntries.map((entry) => entry.path))
      },
      {
        key: 'cut',
        icon: <Scissors className="size-3.5" />,
        label: '剪切',
        disabled: !count,
        onClick: () => browser.cutSelection(selectedEntries.map((entry) => entry.path))
      },
      {
        key: 'paste',
        icon: <ClipboardPaste className="size-3.5" />,
        label: browser.clipboard
          ? `粘贴 ${browser.clipboard.paths.length} 项到当前目录`
          : '剪贴板是空的',
        disabled: !browser.clipboard,
        onClick: () => void browser.paste()
      }
    )
  }
  if (source.rename) {
    actions.push({
      key: 'rename',
      icon: <Pencil className="size-3.5" />,
      label: '重命名',
      disabled: !singleEntry,
      dividerBefore: actions.length > 0,
      onClick: () => singleEntry && setNameDialog({ kind: 'rename', entry: singleEntry })
    })
  }
  if (source.remove) {
    actions.push({
      key: 'delete',
      icon: <Trash2 className="size-3.5" />,
      label: canTrash
        ? count > 1
          ? `把选中的 ${count} 项移到回收站`
          : '移到回收站'
        : count > 1
          ? `删除选中的 ${count} 项（不可恢复）`
          : '删除（不可恢复）',
      disabled: !count,
      danger: true,
      onClick: () => requestDelete(selectedEntries.map((entry) => entry.path))
    })
  }
  actions.push({
    key: 'properties',
    icon: <Info className="size-3.5" />,
    label: '属性',
    disabled: !singleEntry,
    onClick: () => singleEntry && setPropsEntry(singleEntry)
  })
  if (source.batchRename) {
    actions.push({
      key: 'batch-rename',
      icon: <ListOrdered className="size-3.5" />,
      label: '批量重命名为「名字 (1).ext」「名字 (2).ext」…',
      disabled: count < 2,
      onClick: () => setNameDialog({ kind: 'batch-rename' })
    })
  }
  if (source.compress) {
    actions.push({
      key: 'compress',
      icon: <FileArchive className="size-3.5" />,
      label: '压缩为 zip',
      disabled: !count,
      dividerBefore: true,
      onClick: () => setCompressOpen(true)
    })
  }
  if (
    source.extract &&
    singleEntry &&
    !singleEntry.isLink && kindOf(singleEntry.name, singleEntry.isDir) === 'archive'
  ) {
    actions.push({
      key: 'extract',
      icon: <FolderInput className="size-3.5" />,
      label: '解压到…',
      onClick: () => setExtractEntry(singleEntry)
    })
  }
  actions.push({
    key: 'clear',
    icon: <X className="size-3.5" />,
    label: '取消选择',
    disabled: !count,
    dividerBefore: true,
    onClick: browser.clearSelection
  })

  // ---------------- 上传下拉的额外项 ----------------

  // 与上传项之间的分隔线由 BrowserToolbar 统一添加，额外项不再自带。
  const remoteDownloadItem = source.downloadUrl ? (
    <DropdownMenuItem onSelect={() => setDownloadUrlOpen(true)}>
      <Globe className="size-3.5" />
      远程下载
    </DropdownMenuItem>
  ) : null
  const uploadExtra =
    remoteDownloadItem || uploadMenuExtra ? (
      <>
        {remoteDownloadItem}
        {uploadMenuExtra}
      </>
    ) : null

  return (
    <div className="@container/file-browser flex h-full min-h-0 flex-col bg-background">
      <BrowserToolbar
        browser={browser}
        title={title}
        uploadMenuExtra={uploadExtra}
        placesMenuExtra={placesMenuExtra}
        extra={toolbarExtra}
        onPickFiles={pickFiles}
        onPickDir={pickDir}
        onNewDraft={onNewDraft}
        onNewFile={source.createFile ? () => setNameDialog({ kind: 'new-file' }) : undefined}
        onNewDir={source.mkdir ? () => setNameDialog({ kind: 'new-dir' }) : undefined}
        uploadDisabled={uploadDisabled}
      />

      <BrowserSelectionBar
        count={count}
        actions={actions}
        blankMenu={renderBlankMenu()}
      />

      {openWithEntry && openWithEntry.sourceKey === source.key && <OpenWithDialog key={openWithEntry.entry.path} path={openWithEntry.entry.path} previewOnly
        onClose={() => setOpenWithEntry(null)}
        onChoose={opener => { setOpenWithEntry(null); onOpenFile?.(openWithEntry.entry, opener) }}
      />}
      <BrowserContent
        browser={browser}
        loadingText={loadingText}
        uploadDisabled={uploadDisabled}
        mediaUrl={source.mediaUrl}
        cachePrefix={`${source.key}:`}
        onOpenEntry={(entry) => {
          if (entry.isLink && source.inspectLink) runLink(entry, 'open')
          else if (linkKind(entry) && source.inspectLink) setPropsEntry(entry)
          else if (entry.isDir) void browser.navigateTo(entry.path)
          else onOpenFile?.(entry)
        }}
        onRequestRename={(entry) => setNameDialog({ kind: 'rename', entry })}
        onRequestDelete={requestDelete}
        renderEntryMenu={renderEntryMenu}
        renderBlankMenu={renderBlankMenu}
      />

      <BrowserProgress progress={browser.progress} directory={source.key === 'local' ? browser.path : undefined} />

      {/* 隐藏的文件选择框：上传文件（多选）/ 上传文件夹 */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length) void browser.upload(files)
        }}
      />
      <input
        ref={dirInputRef}
        type="file"
        {...({ webkitdirectory: '' } as Record<string, string>)}
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length) void browser.upload(files)
        }}
      />

      <NameDialog
        open={nameDialog !== null}
        title={
          nameDialog?.kind === 'new-dir'
            ? '新建文件夹'
            : nameDialog?.kind === 'new-file'
              ? '新建文件'
              : nameDialog?.kind === 'batch-rename'
                ? '批量重命名'
                : '重命名'
        }
        description={
          nameDialog?.kind === 'batch-rename'
            ? `选中的 ${count} 项会变成「名字 (1).ext」「名字 (2).ext」…`
            : nameDialog?.kind === 'rename'
              ? nameDialog.entry.path
              : browser.path
        }
        label={nameDialog?.kind === 'batch-rename' ? '新名字（不含序号与扩展名）' : '名字'}
        defaultValue={nameDialog?.kind === 'rename' ? nameDialog.entry.name : ''}
        confirmText={
          nameDialog?.kind === 'new-dir' || nameDialog?.kind === 'new-file' ? '创建' : '确定'
        }
        onOpenChange={(open) => !open && setNameDialog(null)}
        onSubmit={(value) => {
          if (!nameDialog) return
          if (nameDialog.kind === 'new-dir') void browser.mkdir(value)
          else if (nameDialog.kind === 'new-file') void browser.createFile(value)
          else if (nameDialog.kind === 'rename') void browser.rename(nameDialog.entry.path, value)
          else void browser.batchRename(selectedEntries.map((entry) => entry.path), value)
        }}
      />

      <ConfirmDialog
        open={confirm !== null}
        destructive={!toTrash}
        title={toTrash ? t('移到回收站？') : canTrash ? t('彻底删除？') : t('删除？')}
        description={
          deletingLink ? t('仅移除链接，不会删除它指向的文件或文件夹。') : toTrash
            ? t('所选项目会移到回收站，之后可以还原。')
            : t('所选项目将被永久删除，无法恢复。')
        }
        extra={(confirm?.paths ?? []).join('\n')}
        confirmText={toTrash ? t('移到回收站') : canTrash ? t('彻底删除') : t('删除')}
        onOpenChange={(open) => !open && setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return
          void browser.remove(confirm.paths, confirm.mode)
        }}
      >
        {canTrash && confirm && (
          <Label htmlFor={permanentId} className="flex min-h-6 cursor-pointer items-center gap-2">
            <Checkbox
              id={permanentId}
              checked={!toTrash}
              onCheckedChange={(checked) => requestDelete(confirm.paths, checked)}
            />
            {t('直接删除，不移到回收站')}
          </Label>
        )}
      </ConfirmDialog>

      <PropertiesDialog entry={propsEntry} onClose={() => setPropsEntry(null)}>
        {propsEntry && linkKind(propsEntry) && source.inspectLink && (
          <LinkDetails entry={propsEntry} inspect={source.inspectLink} run={action => runLink(propsEntry, action)} />
        )}
      </PropertiesDialog>

      {source.compress ? (
        <CompressDialog
          open={compressOpen}
          count={count}
          defaultName={
            count === 1 ? `${selectedEntries[0].name.replace(/\.[^.]+$/, '')}.zip` : 'archive.zip'
          }
          dirPath={browser.path}
          onOpenChange={setCompressOpen}
          onConfirm={(fileName) => {
            void browser.compress(
              selectedEntries.map((entry) => entry.path),
              browser.source.join(browser.path, fileName)
            )
          }}
        />
      ) : null}

      {source.extract ? (
        <ExtractDialog
          open={!!extractEntry}
          archive={extractEntry}
          defaultTarget={
            extractEntry ? extractEntry.path.replace(/\.(zip|tar\.gz|tgz|tar|gz)$/i, '') : ''
          }
          onOpenChange={(open) => !open && setExtractEntry(null)}
          onConfirm={(target) => {
            if (extractEntry) void browser.extract(extractEntry.path, target)
          }}
        />
      ) : null}

      {source.downloadUrl ? (
        <DownloadUrlDialog
          open={downloadUrlOpen}
          dirPath={browser.path}
          onOpenChange={setDownloadUrlOpen}
          onConfirm={(url, name) => void browser.downloadUrl(url, name)}
        />
      ) : null}
    </div>
  )
}
