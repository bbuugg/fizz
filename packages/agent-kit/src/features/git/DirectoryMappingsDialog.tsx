/**
 * Git 目录映射（IDEA 风格）：把工作区内任意深度的子目录登记成 Git 面板可选仓库。
 *
 * 与自动扫描（工作区根 + 一级子目录）互补，解决 monorepo 里 `.git` 藏在
 * `apps/backend` 这类深层目录时 Git 面板看不到的问题。配置落在
 * `<工作区>/.fizz/workspace.json` 的 `gitDirectoryMappings`，读写都走
 * `getWorkspaceConfig` / `saveWorkspaceConfig` —— 保存时原样带回
 * `quickActions` / `approvedCommands`，不冲掉其他工作区配置。
 *
 * 这里只做前端格式校验与提交；「目标必须是真实仓库根、且未越出工作区」由服务端
 * 解析 `?repo=` 时现校验（`apps/server/src/lib/git-repositories.ts`）。
 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { FolderGit2, FolderOpen, Pencil, Plus, Trash2 } from 'lucide-react'
import type { AgentApi } from '@fizz/agent-client/api'
import {
  WORKSPACE_CONFIG_VERSION,
  normalizeGitDirectoryMapping,
  validateGitDirectoryMapping,
  type GitDirectoryMapping,
  type WorkspaceConfigSnapshot
} from '@fizz/workspace/workspace-config'
import { ServerDirPicker } from '@fizz/agent-kit/shared/components/ServerDirPicker'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@fizz/ui/empty'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { workspaceDirSource } from './workspace-dir-source'

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function emptyDraft(): GitDirectoryMapping {
  return { name: '', path: '' }
}

export function DirectoryMappingsDialog({
  open,
  onOpenChange,
  api,
  workspaceId,
  onChanged
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  api: AgentApi
  workspaceId: string
  /** 保存成功后通知 GitPanel 重扫仓库列表 */
  onChanged?: () => void
}) {
  const tr = useT()
  const apiRef = useRef(api)
  apiRef.current = api
  const [snapshot, setSnapshot] = useState<WorkspaceConfigSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<GitDirectoryMapping | null>(null)
  /** 正在编辑的原有条目下标；null 表示新增 */
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  /** 目录选择器开关（只浏览工作区内目录，路径恒为相对路径） */
  const [pickerOpen, setPickerOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setSnapshot(null)
    setDraft(null)
    setEditingIndex(null)
    setPickerOpen(false)
    setError('')
    setLoading(true)
    void apiRef.current
      .getWorkspaceConfig(workspaceId)
      .then((result) => { if (!cancelled) setSnapshot(result) })
      .catch((err: unknown) => { if (!cancelled) setError(errText(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, workspaceId])

  const mappings = snapshot?.config.gitDirectoryMappings ?? []

  /** 整体写回 gitDirectoryMappings，保留配置里的其他字段 */
  const persist = async (next: GitDirectoryMapping[]): Promise<boolean> => {
    if (!snapshot || saving) return false
    setSaving(true)
    try {
      const saved = await apiRef.current.saveWorkspaceConfig(workspaceId, {
        version: snapshot.config.version || WORKSPACE_CONFIG_VERSION,
        quickActions: snapshot.config.quickActions,
        approvedCommands: snapshot.config.approvedCommands,
        gitDirectoryMappings: next
      })
      setSnapshot(saved)
      onChanged?.()
      return true
    } catch (err) {
      toast.error(tr('保存失败：{error}', { error: errText(err) }))
      return false
    } finally {
      setSaving(false)
    }
  }

  const submitDraft = async () => {
    if (!draft || !snapshot) return
    const normalized = normalizeGitDirectoryMapping(draft)
    if (!normalized) {
      toast.warning(tr('显示名不能含斜杠等特殊字符；路径需为工作区内的相对路径，例如 apps/backend'))
      return
    }
    const others = editingIndex === null ? mappings : mappings.filter((_, i) => i !== editingIndex)
    const invalid = validateGitDirectoryMapping(normalized, others)
    if (invalid) {
      toast.warning(invalid)
      return
    }
    const next = editingIndex === null
      ? [...mappings, normalized]
      : mappings.map((item, i) => (i === editingIndex ? normalized : item))
    if (await persist(next)) {
      setDraft(null)
      setEditingIndex(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onOpenChange(false))}>
      {/* 与 QuickActionsDialog / ScriptEditDialog 同一套排版：DialogContent 保留 p-4，
          中间滚动区才挂 data-dialog-scroll（那条 CSS 用 -1rem 抵消 p-4 把滚动条贴到右沿），
          别改 p-0；底栏用普通 div + data-slot，避开 DialogFooter 的 -mx-4 -mb-4 与 sm:flex-row。 */}
      <DialogContent className="flex max-h-[min(560px,85dvh)] flex-col gap-3 overflow-hidden sm:max-w-lg">
        <DialogHeader className="shrink-0 pr-12">
          <DialogTitle>{tr('Git 目录映射')}</DialogTitle>
          <DialogDescription>
            {tr('把工作区内深层子目录登记为独立仓库；自动扫描仍覆盖工作区根与一级子目录。')}
          </DialogDescription>
        </DialogHeader>

        <div data-dialog-scroll="" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pt-1">
          {error ? (
            <div className="rounded-md border border-destructive/50 p-3 text-sm text-destructive">{error}</div>
          ) : loading || !snapshot ? (
            <div className="py-8 text-center text-sm text-muted-foreground">{tr('加载中…')}</div>
          ) : draft ? (
            <div className="flex flex-col gap-3 rounded-md border border-border p-3">
              <div className="text-sm font-medium">
                {editingIndex === null ? tr('添加映射') : tr('编辑映射')}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <Label className="mb-1 block text-xs text-muted-foreground" htmlFor="git-mapping-name">{tr('显示名')}</Label>
                  <Input
                    id="git-mapping-name"
                    variant="muted"
                    placeholder={tr('例如：后端')}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') void submitDraft() }}
                  />
                </div>
                <div className="min-w-0">
                  <Label id="git-mapping-path-label" className="mb-1 block text-xs text-muted-foreground">{tr('相对目录路径')}</Label>
                  {/* 只从目录选择器选，不手敲：避免绝对路径 / '..' / 仓库内普通子目录 */}
                  <Button
                    type="button"
                    variant="outline"
                    aria-labelledby="git-mapping-path-label"
                    className="w-full justify-start gap-2 font-mono text-xs"
                    onClick={() => setPickerOpen(true)}
                  >
                    <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className={cn('truncate', !draft.path && 'text-muted-foreground')}>
                      {draft.path || tr('选择工作区内的目录')}
                    </span>
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {tr('从工作区目录树里选中 git 仓库根（不能是仓库内的普通子目录）；「.」代表工作区根。')}
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" disabled={saving} onClick={() => { setDraft(null); setEditingIndex(null) }}>
                  {tr('取消')}
                </Button>
                <Button size="sm" disabled={saving} onClick={() => void submitDraft()}>
                  {saving ? tr('保存中…') : tr('保存')}
                </Button>
              </div>
            </div>
          ) : mappings.length === 0 ? (
            <Empty className="border border-border/70 py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon"><FolderGit2 /></EmptyMedia>
                <EmptyTitle>{tr('还没有目录映射')}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            mappings.map((mapping, index) => (
              <div key={`${mapping.name}:${index}`} className="flex shrink-0 items-center gap-2 rounded-md border border-border/70 px-3 py-2">
                <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{mapping.name}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground" title={mapping.path}>{mapping.path}</div>
                </div>
                <Button variant="ghost" size="icon-xs" aria-label={tr('编辑映射')} onClick={() => { setDraft({ ...mapping }); setEditingIndex(index) }}>
                  <Pencil />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label={tr('删除映射')} disabled={saving} onClick={() => void persist(mappings.filter((_, i) => i !== index))}>
                  <Trash2 />
                </Button>
              </div>
            ))
          )}
        </div>

        <div data-slot="dialog-footer" className="shrink-0 border-t border-border pt-3">
          <div className="flex flex-col gap-2">
            <Button
              variant="outline"
              disabled={saving || loading || !snapshot || !!draft}
              onClick={() => { setEditingIndex(null); setDraft(emptyDraft()) }}
              className="w-full border-dashed"
            >
              <Plus className="size-3.5" />
              {tr('添加目录映射')}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              {tr('配置保存在 {file}', { file: '.fizz/workspace.json' })}
            </p>
          </div>
        </div>
      </DialogContent>

      {/* 工作区内目录选择器（与 GitCloneDialog 同构，挂在 Dialog 里共用开关） */}
      <ServerDirPicker
        source={workspaceDirSource(apiRef.current, workspaceId)}
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        initialPath={draft?.path && draft.path !== '.' ? draft.path : ''}
        title={tr('选择目录')}
        description={tr('只列出工作区内的目录；选中的目录需是 git 仓库根。')}
        pathPlaceholder={tr('相对工作区根的路径，回车跳转')}
        onPick={(path) => setDraft((prev) => (prev ? { ...prev, path: path || '.' } : prev))}
      />
    </Dialog>
  )
}
