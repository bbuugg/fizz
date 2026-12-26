import { useEffect, useMemo, useState } from 'react'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Spinner } from '@fizz/ui/spinner'
import { Folder, FolderPlus, Search } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { buildGroupOptions, errText } from './common'
import type { ApiGroup } from '../shared/types'

/** 「未分组」哨兵值（Base UI 的列表 key 不用空串） */
const NONE = '__none__'

interface SaveRequestDialogProps {
  ctx: any
  open: boolean
  onOpenChange: (open: boolean) => void
  groups: ApiGroup[]
  defaultName: string
  defaultGroupId?: string
  editing?: boolean
  saving?: boolean
  onConfirm: (name: string, groupId: string | undefined) => void | Promise<void>
}

/**
 * 保存请求弹窗：输入请求名称、搜索并选择一个分组，也支持直接新建分组。
 *
 * 面板里不再放分组下拉，保存入口统一走这里；新建分组成功后把新分组选中，
 * 这样用户不用关掉弹窗再重新找一遍。
 */
function SaveRequestDialog({
  ctx,
  open,
  onOpenChange,
  groups,
  defaultName,
  defaultGroupId,
  editing,
  saving,
  onConfirm
}: SaveRequestDialogProps) {
  const t = ctx.i18n.t
  const [localGroups, setLocalGroups] = useState<ApiGroup[]>(groups)
  const [dialogName, setDialogName] = useState(defaultName)
  const [selectedId, setSelectedId] = useState<string>(defaultGroupId || NONE)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [creatingBusy, setCreatingBusy] = useState(false)

  // 每次打开时重置表单，并拉一份最新分组（新建的分组可能还没同步到父组件的 data）
  useEffect(() => {
    if (!open) return
    setLocalGroups(groups)
    setDialogName(defaultName)
    setSelectedId(defaultGroupId || NONE)
    setQuery('')
    setCreating(false)
    setNewGroupName('')
    let alive = true
    void ctx
      .rpc('data.get')
      .then((next: any) => {
        if (alive && Array.isArray(next?.groups)) setLocalGroups(next.groups)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // 只在打开瞬间初始化，不随父组件重渲染重置用户输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const options = useMemo(() => buildGroupOptions(localGroups), [localGroups])
  const keyword = query.trim().toLowerCase()
  const filtered = useMemo(
    () => (!keyword ? options : options.filter((opt) => opt.name.toLowerCase().includes(keyword))),
    [options, keyword]
  )
  const showNone = !keyword || t("未分组").toLowerCase().includes(keyword)

  const createGroup = async () => {
    const name = newGroupName.trim()
    if (!name || creatingBusy) return
    setCreatingBusy(true)
    const before = new Set(localGroups.map((g) => g.id))
    try {
      const next = (await ctx.rpc('group.save', { name })) as ApiGroup[]
      setLocalGroups(next)
      const added = next.find((g) => !before.has(g.id))
      if (added) setSelectedId(added.id)
      setCreating(false)
      setNewGroupName('')
    } catch (err) {
      ctx.notify.error(t("保存失败：") + errText(err))
    } finally {
      setCreatingBusy(false)
    }
  }

  const confirm = () => {
    if (saving) return
    void onConfirm(dialogName.trim(), selectedId === NONE ? undefined : selectedId)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base uppercase tracking-wide">{editing ? t("编辑请求") : t("保存请求")}</DialogTitle>
          <DialogDescription>{t("保存到分组后可在侧边栏里再次打开。")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="api-request-save-name">{t("请求名称")}</Label>
            <Input
              variant="muted"
              autoFocus
              id="api-request-save-name"
              value={dialogName}
              placeholder={t("留空则显示为「方法 + 地址」")}
              onChange={(e) => setDialogName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  confirm()
                }
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline gap-2">
              <Label>{t("保存到")}</Label>
              <span className="text-xs text-muted-foreground">{t("选择分组")}</span>
            </div>
            <div className="flex flex-col overflow-hidden rounded-md border">
              <div className="flex items-center gap-2 border-b px-2.5">
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("搜索分组…")}
                  className="h-9 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
              <div className="flex max-h-64 min-h-40 flex-col gap-0.5 overflow-auto p-1">
                {showNone && (
                  <button
                    type="button"
                    onClick={() => setSelectedId(NONE)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md py-1.5 pl-2 pr-2 text-left text-sm transition-colors',
                      selectedId === NONE
                        ? 'bg-secondary text-foreground'
                        : 'text-foreground hover:bg-muted'
                    )}
                  >
                    <Folder className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{t("未分组")}</span>
                  </button>
                )}
                {filtered.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSelectedId(opt.id)}
                    style={{ paddingLeft: `${8 + opt.depth * 16}px` }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm transition-colors',
                      selectedId === opt.id
                        ? 'bg-secondary text-foreground'
                        : 'text-foreground hover:bg-muted'
                    )}
                  >
                    <Folder className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{opt.name}</span>
                  </button>
                ))}
                {!showNone && !filtered.length && (
                  <div className="flex flex-1 items-center justify-center py-6 text-xs text-muted-foreground">
                    {t("没有匹配的分组")}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {creating ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                variant="muted"
                autoFocus
                className="h-8 w-36"
                value={newGroupName}
                placeholder={t("分组名称")}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void createGroup()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setCreating(false)
                    setNewGroupName('')
                  }
                }}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={creatingBusy || !newGroupName.trim()}
                onClick={() => void createGroup()}
              >
                {creatingBusy ? <Spinner className="size-3.5" /> : t("创建")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={creatingBusy}
                onClick={() => {
                  setCreating(false)
                  setNewGroupName('')
                }}
              >
                {t("取消")}
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="gap-1.5 text-muted-foreground"
              onClick={() => setCreating(true)}
            >
              <FolderPlus className="size-3.5" />
              {t("新建分组")}
            </Button>
          )}
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("取消")}
            </Button>
            <Button disabled={saving} onClick={confirm}>
              {saving ? <Spinner className="size-3.5" /> : null}
              {t("保存")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export { SaveRequestDialog }
