/**
 * 文件管理器面板（主区域单例标签 `files:list`）：本地文件系统。
 *
 * 这一层只剩「适配」：建本地数据源、拼共享浏览器、挂预览/编辑与回收站。浏览、多选、
 * 历史、剪贴板、拖拽、框选、右键菜单、工具栏、通用弹窗全在 `features/file-browser/`，
 * 与 SFTP 面板共用同一份实现。
 *
 * 编辑 / 压缩 / 解压 / 远程下载是本地独有（服务端 `/api/files/*` 才有这些能力），
 * 由 `BrowserSource` 的可选方法驱动显隐。
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { FolderPlus, Trash2 } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { ContextMenuItem } from '@fizz/ui/context-menu'
import { addFolderToWorkspace } from '@fizz/agent-kit/features/chat/select-new-workspace'
import { DropdownMenuItem } from '@fizz/ui/dropdown-menu'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { filesTabKey } from '@fizz/agent-kit/shared/lib/panel-tabs'
import {
  getToolTab,
  getToolTabsVersion,
  openLocalTerminalTab,
  subscribeToolTabs
} from '@fizz/agent-kit/shared/lib/tool-tabs'
import { FileBrowser } from '@fizz/agent-kit/features/file-browser/file-browser'
import { useFileBrowser } from '@fizz/agent-kit/features/file-browser/use-file-browser'
import type { BrowserEntry } from '@fizz/agent-kit/features/file-browser/browser-types'
import { createLocalBrowserSource } from '@fizz/agent-kit/features/file-manager/local-browser-source'
import { useTrash } from '@fizz/agent-kit/features/file-manager/use-trash'
import { TrashView } from '@fizz/agent-kit/features/file-manager/trash-view'
import type { PluginFileOpenerView } from '@fizz/plugin'
import { FilePreviewDialog } from '@fizz/agent-kit/features/file-manager/FilePreviewDialog'
import {
  FileEditorDialog,
  type FileEditorTarget
} from '@fizz/agent-kit/features/file-manager/FileEditorDialog'
import { useDirectoryPicker } from '@fizz/agent-kit/shared/hooks/use-directory-picker'
import { dirOf, trimSep } from '@fizz/agent-kit/features/file-browser/paths'

export function FileManagerPanel(): React.JSX.Element {
  const { app, terminalShellId } = useAppContext()
  const t = useT()
  const directoryPicker = useDirectoryPicker(app)
  /** 最新 api 的 ref（`app` 每次渲染都是新对象，绝不进依赖数组） */
  const apiRef = useRef(app.api)
  apiRef.current = app.api

  /** 登记表的版本号：`openFilesTab(path)` 就地改了表，`panel-store` 却不 emit */
  useSyncExternalStore(subscribeToolTabs, getToolTabsVersion, getToolTabsVersion)
  const filesTab = getToolTab(filesTabKey())
  const requestedPath = filesTab?.kind === 'files' ? filesTab.filesPath : undefined
  const requestSeq = filesTab?.kind === 'files' ? (filesTab.filesRequestSeq ?? 0) : 0

  /** 数据源只建一次：它靠 getApi 闭包读 ref，host / 连接变化都不需要重建 */
  const source = useMemo(() => createLocalBrowserSource(() => apiRef.current), [])
  // 首屏带请求路径就直接进那个目录；之后的新请求走下面的 navigateTo
  const browser = useFileBrowser(source, requestedPath)

  const [mode, setMode] = useState<'files' | 'trash'>('files')
  const trash = useTrash(mode === 'trash')

  const [previewEntry, setPreviewEntry] = useState<(BrowserEntry & { selectedOpener?: PluginFileOpenerView }) | null>(null)
  const [editorTarget, setEditorTarget] = useState<FileEditorTarget | null>(null)
  const draftSeq = useRef(0)

  /**
   * 「在某个目录打开」指令：首屏已由 `useFileBrowser` 的初始路径处理，这里只接后续请求
   * （标签已开着时再点插件目录的入口）。序号不变就不动作 —— `navigateTo` 的引用会随
   * 历史变化，不能拿它当触发条件。
   */
  const handledSeqRef = useRef(requestSeq)
  const { navigateTo } = browser
  useEffect(() => {
    if (requestSeq === handledSeqRef.current) return
    handledSeqRef.current = requestSeq
    if (!requestedPath) return
    setMode('files')
    void navigateTo(requestedPath)
  }, [requestSeq, requestedPath, navigateTo])

  if (mode === 'trash') {
    return <TrashView trash={trash} onBack={() => setMode('files')} />
  }

  return (
    <>
      <FileBrowser
        browser={browser}
        onPickDirectory={directoryPicker.pick}
        uploadDisabled={browser.loading}
        onOpenFile={(entry, selectedOpener) => setPreviewEntry({ ...entry, selectedOpener })}
        onEdit={(entry) => setEditorTarget({ kind: 'file', entry })}
        onOpenInTerminal={(dir) => {
          openLocalTerminalTab({ cwd: dir, shellId: terminalShellId })
        }}
        extraItemMenu={(entry, targets) =>
          entry.isDir && targets.length === 1 ? (
            <ContextMenuItem onSelect={() => void addFolderToWorkspace(app, entry.path)}>
              <FolderPlus className="size-3.5" />
              {t('添加到工作区')}
            </ContextMenuItem>
          ) : null
        }
        onNewDraft={() =>
          setEditorTarget({
            kind: 'untitled',
            id: ++draftSeq.current,
            name: t('未命名.txt')
          })
        }
        placesMenuExtra={
          <DropdownMenuItem onSelect={() => setMode('trash')}>
            <Trash2 className="size-3.5" />
            {t('回收站')}
          </DropdownMenuItem>
        }
      />

      {directoryPicker.node}
      <FilePreviewDialog
        onExtract={browser.extract}
        onPickDirectory={directoryPicker.pick}
        selectedOpener={previewEntry?.selectedOpener}
        entry={previewEntry}
        onClose={() => setPreviewEntry(null)}
        onEdit={(target) => {
          setPreviewEntry(null)
          setEditorTarget({ kind: 'file', entry: target })
        }}
      />

      <FileEditorDialog
        target={editorTarget}
        source={source}
        initialDir={browser.path}
        onClose={() => setEditorTarget(null)}
        onSaved={(path) => {
          if (!path) {
            browser.reload({ silent: true })
            return
          }
          const dir = dirOf(path)
          if (trimSep(dir) === trimSep(browser.path)) {
            browser.reload({ silent: true })
            browser.setSelected(new Set([path]))
          } else {
            void browser.navigateTo(dir).then(() => browser.setSelected(new Set([path])))
          }
        }}
      />
    </>
  )
}
