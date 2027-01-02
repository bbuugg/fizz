/**
 * SFTP 文件管理页（主区域标签）：浏览 / 管理远程主机的文件系统。
 *
 * 这一层只剩「适配」：把 `/api/sftp/*` 包成 `BrowserSource`，再渲染共享 `FileBrowser`。
 * 网格/列表、面包屑、前进后退、框选、多选、剪贴板、拖拽移动、键盘快捷键、右键菜单、
 * 图标操作栏与本地文件管理器**是同一份实现**（`features/file-browser/`）。
 *
 * 远端能力差异（没有编辑/压缩/解压/新建空文件/回收站/批量重命名）由数据源的可选
 * 方法自动隐藏入口；「复制到…/移动到…」与「跳转路径」作为额外入口保留。
 *
 * ⚠️ `app` 不进依赖：数据源靠 `apiRef` 读最新值，`useFileBrowser` 只在 `source.key`
 * （`sftp:<hostId>`）变化时重新初始化。
 */
import { useMemo, useRef, useState } from 'react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { ArrowRightLeft, Copy, FolderSearch } from 'lucide-react'
import { ContextMenuItem } from '@fizz/ui/context-menu'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { ToolButton } from '@fizz/agent-kit/features/file-browser/browser-tile'
import { NameDialog } from '@fizz/agent-kit/features/file-browser/browser-dialogs'
import { FileBrowser } from '@fizz/agent-kit/features/file-browser/file-browser'
import { useFileBrowser } from '@fizz/agent-kit/features/file-browser/use-file-browser'
import type { BrowserEntry } from '@fizz/agent-kit/features/file-browser/browser-types'
import { createSftpBrowserSource } from '@fizz/agent-kit/features/sftp/sftp-browser-source'
import type { PluginFileOpenerView } from '@fizz/plugin'
import { FilePreviewDialog } from '@fizz/agent-kit/features/file-manager/FilePreviewDialog'
import type { SshHostConfig } from '@fizz/workspace/host-types'

export function SftpPanel({ host }: { host: SshHostConfig }): React.JSX.Element {
  const tr = useT()
  const { app } = useAppContext()
  /** 最新 api 的 ref（`app` 每次渲染都是新对象，绝不进依赖数组） */
  const apiRef = useRef(app.api)
  apiRef.current = app.api
  /** 主机对象的最新值（数据源只按连接参数重建，`host` 对象本身不进依赖） */
  const hostRef = useRef(host)
  hostRef.current = host

  // 连接参数变了才重建数据源；`app` / `host` 对象本身不参与
  const source = useMemo(
    () => createSftpBrowserSource(hostRef.current, () => apiRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [host.id, host.name, host.username, host.host, host.port]
  )
  const browser = useFileBrowser(source)
  const [previewEntry, setPreviewEntry] = useState<(BrowserEntry & { selectedOpener?: PluginFileOpenerView }) | null>(null)

  /** 本主机有上传在跑：顶住「同一台主机不要并发刷连接」 */
  const uploading = useAgentStore((s) =>
    s.transfers.some((t) => t.kind === 'upload' && t.status === 'active' && t.hostId === host.id)
  )

  /** 「复制到… / 移动到…」弹窗 */
  const [targetOp, setTargetOp] = useState<{
    entries: BrowserEntry[]
    mode: 'move' | 'copy'
  } | null>(null)
  const [targetDir, setTargetDir] = useState('')

  /** 「跳转路径」弹窗（面包屑只能回到祖先，远端常要直接跳到 /etc/nginx 这种） */
  const [jumpOpen, setJumpOpen] = useState(false)

  const entriesOf = (paths: string[]): BrowserEntry[] =>
    paths
      .map((path) => browser.entries.find((entry) => entry.path === path))
      .filter((entry): entry is BrowserEntry => entry !== undefined)

  const openTargetOp = (paths: string[], mode: 'move' | 'copy'): void => {
    setTargetDir(browser.path)
    setTargetOp({ entries: entriesOf(paths), mode })
  }

  return (
    <>
      <FileBrowser
        browser={browser}
        loadingText={tr('正在连接…')}
        uploadDisabled={browser.loading || Boolean(browser.error) || uploading}
        onOpenFile={(entry, selectedOpener) => setPreviewEntry({ ...entry, selectedOpener })}
        toolbarExtra={
          <ToolButton
            icon={<FolderSearch className="size-4" />}
            label={tr('跳转路径')}
            onClick={() => setJumpOpen(true)}
          />
        }
        extraItemMenu={(entry, targets) => (
          <>
            <ContextMenuItem onSelect={() => openTargetOp(targets, 'copy')}>
              <Copy className="size-3.5" />
              {tr('复制到…')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => openTargetOp(targets, 'move')}>
              <ArrowRightLeft className="size-3.5" />
              {tr('移动到…')}
            </ContextMenuItem>
          </>
        )}
      />

      <FilePreviewDialog
        selectedOpener={previewEntry?.selectedOpener}
        key={source.key}
        entry={previewEntry}
        source={source.preview}
        onClose={() => setPreviewEntry(null)}
      />

      <NameDialog
        open={targetOp !== null}
        title={targetOp?.mode === 'move' ? tr('移动到…') : tr('复制到…')}
        description={
          targetOp
            ? tr('将{verb} {count} 项{suffix}到指定目录', {
                verb: targetOp.mode === 'move' ? tr('移动') : tr('复制'),
                count: targetOp.entries.length,
                suffix: targetOp.entries.some((entry) => entry.isDir) ? tr('（含文件夹，将递归处理）') : ''
              })
            : undefined
        }
        label={tr('目标目录')}
        defaultValue={targetDir}
        confirmText={tr('确定')}
        onOpenChange={(open) => !open && setTargetOp(null)}
        onSubmit={(value) => {
          if (!targetOp) return
          void browser.transfer(
            targetOp.entries.map((entry) => entry.path),
            value,
            targetOp.mode
          )
        }}
      />

      <NameDialog
        open={jumpOpen}
        title={tr('跳转路径')}
        description={tr('输入远端绝对路径，如 /var/www')}
        label={tr('路径')}
        defaultValue={browser.path}
        confirmText={tr('跳转')}
        onOpenChange={setJumpOpen}
        onSubmit={(value) => void browser.navigateTo(value)}
      />
    </>
  )
}
