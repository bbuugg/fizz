import { useCallback, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import { Input } from '@fizz/ui/input'
import { SearchField } from '@fizz/ui/search-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { Skeleton } from '@fizz/ui/skeleton'
import { Spinner } from '@fizz/ui/spinner'
import { Textarea } from '@fizz/ui/textarea'
import { Cable, FileCode2, FileJson, FolderPlus, Plus } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { parseOpenApiSpec, type OpenApiImportResult } from './openapi-import'
import {
  buildGroupOptions,
  DND_MIME,
  errText,
  FILL_MIN_HEIGHT,
  HEADER_ICON,
  SUB_TREE,
  TOP_GROUP,
  TREE_COLLAPSE,
  useApiData,
  type DragPayload,
  type T
} from './common'
import {
  buildApiTree,
  countSubtreeRequests,
  filterApiTree,
  flattenApiBlocks,
  parseCurl,
  requestNameOf,
  subtreeOfGroups,
  type ApiBlock,
  type ApiGroupNode
} from './client-utils'
import { ApiGroupRow } from './ApiGroupRow'
import { SaveRequestDialog } from './SaveRequestDialog'
import { ApiRequestRow } from './ApiRequestRow'
import { ApiHistoryGroup } from './ApiHistoryGroup'
import { UngroupedDropZone } from './UngroupedDropZone'
import type { ApiData, ApiGroup, ApiHistoryEntry, ApiRequestEntry } from '../shared/types'

/** 侧栏加载骨架：几何与真实行对齐（图标 + 单行文字） */
function SidebarRowsSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-0.5" aria-busy="true" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-8 items-center gap-2 px-1.5">
          <Skeleton className="size-4 shrink-0 rounded-[4px]" />
          <Skeleton className={cn('h-3', i % 2 === 0 ? 'w-2/3' : 'w-1/2')} />
        </div>
      ))}
    </div>
  )
}

function SidebarSurface({ ctx }: { ctx: any }) {
  const t: T = ctx.i18n.t
  const { data, loading, reload, setData } = useApiData(ctx, true)
  const [search, setSearch] = useState('')
  /** 收起的请求分组（缺省全部展开；搜索期间强制展开） */
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  /** 历史记录组默认收起（与「已归档」一致）；拖过标题行后固定成像素高度，只存内存 */
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyHeight, setHistoryHeight] = useState<number | undefined>(undefined)

  const [curlOpen, setCurlOpen] = useState(false)
  const [curlText, setCurlText] = useState('')

  const [openapiOpen, setOpenapiOpen] = useState(false)
  const [openapiText, setOpenapiText] = useState('')
  const [openapiUrl, setOpenapiUrl] = useState('')
  const [openapiParsed, setOpenapiParsed] = useState<OpenApiImportResult | null>(null)
  const [openapiBusy, setOpenapiBusy] = useState(false)

  const [editing, setEditing] = useState<ApiRequestEntry | null>(null)
  const [editingBusy, setEditingBusy] = useState(false)
  const [groupDialog, setGroupDialog] = useState<{
    open: boolean
    id?: string
    parentId?: string
    name: string
  }>({ open: false, name: '' })

  const [pendingGroupDelete, setPendingGroupDelete] = useState<ApiGroup | null>(null)
  const [deleteGroupRequests, setDeleteGroupRequests] = useState(false)
  const [deleteRequestTarget, setDeleteRequestTarget] = useState<ApiRequestEntry | null>(null)
  const [moveTarget, setMoveTarget] = useState<ApiGroup | null>(null)
  const [moveParent, setMoveParent] = useState<string>(TOP_GROUP)

  /** 当前拖拽载荷（dragover 阶段读不到 dataTransfer，放 ref 里共享） */
  const dragPayloadRef = useRef<DragPayload | null>(null)
  const [dragging, setDragging] = useState<DragPayload | null>(null)

  const groups = data?.groups ?? []
  const requests = data?.requests ?? []
  const history = data?.history ?? []

  const beginDrag = (e: DragEvent<HTMLDivElement>, payload: DragPayload): void => {
    dragPayloadRef.current = payload
    setDragging(payload)
    e.dataTransfer.effectAllowed = 'move'
    try {
      e.dataTransfer.setData(DND_MIME, JSON.stringify(payload))
      e.dataTransfer.setData('text/plain', payload.id)
    } catch {
      // 某些环境不允许写自定义 MIME；载荷本来就在 ref 里
    }
  }
  const endDrag = (): void => {
    dragPayloadRef.current = null
    setDragging(null)
  }
  const getDragPayload = useCallback(() => dragPayloadRef.current, [])

  const openNewRequest = (groupId?: string) =>
    ctx.openView({
      surfaceId: 'request',
      params: { draft: Date.now(), ...(groupId ? { groupId } : {}) },
      label: t('新建 HTTP 请求'),
      title: t('新建 HTTP 请求')
    })

  const openNewWs = (groupId?: string) =>
    ctx.openView({
      surfaceId: 'ws',
      params: { draft: Date.now(), ...(groupId ? { groupId } : {}) },
      label: t('新建 WebSocket'),
      title: t('WebSocket')
    })

  const openRequest = (r: ApiRequestEntry) => {
    const label = r.name || requestNameOf(r.method, r.url) || t(r.protocol === 'ws' ? 'WebSocket' : 'HTTP 请求')
    ctx.openView({
      surfaceId: r.protocol === 'ws' ? 'ws' : 'request',
      params: { requestId: r.id },
      label,
      title: label
    })
  }

  const openHistory = (h: ApiHistoryEntry) => {
    const label = h.method + ' ' + h.url
    ctx.openView({
      surfaceId: 'request',
      params: { historyId: h.id },
      label,
      title: label
    })
  }

  const submitCurl = async () => {
    try {
      const parsed = parseCurl(curlText, t)
      const before = new Set(requests.map((r) => r.id))
      const list = (await ctx.rpc('request.save', {
        request: {
          id: '',
          name: '',
          method: parsed.method,
          url: parsed.url,
          headers: parsed.headers,
          body: parsed.body,
          bodyType: parsed.bodyType ?? (parsed.body ? 'raw' : 'none'),
          bodyUrlencoded: [],
          bodyFormFields: parsed.bodyFields ?? [],
          protocol: 'http'
        }
      })) as ApiRequestEntry[]
      const created = list.find((r) => !before.has(r.id))
      setCurlOpen(false)
      setCurlText('')
      await reload()
      if (created) openRequest(created)
      ctx.notify.success(t('已从 cURL 导入'))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const parseOpenapi = (text: string) => {
    try {
      const parsed = parseOpenApiSpec(text, t)
      setOpenapiParsed(parsed)
    } catch (err) {
      setOpenapiParsed(null)
      ctx.notify.error(errText(err))
    }
  }

  const pickOpenapiFile = async () => {
    try {
      const files = await ctx.pickFiles()
      const file = files?.[0]
      if (!file) return
      const text = new TextDecoder().decode(file.data)
      setOpenapiText(text)
      parseOpenapi(text)
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const fetchOpenapiUrl = async () => {
    if (!openapiUrl.trim()) {
      ctx.notify.warning(t('请填写规格地址'))
      return
    }
    setOpenapiBusy(true)
    try {
      const res = (await ctx.rpc('openapi.fetch', { url: openapiUrl.trim() })) as { text: string }
      setOpenapiText(res.text)
      parseOpenapi(res.text)
    } catch (err) {
      setOpenapiParsed(null)
      ctx.notify.error(errText(err))
    } finally {
      setOpenapiBusy(false)
    }
  }

  const confirmOpenapi = async () => {
    if (!openapiParsed) return
    setOpenapiBusy(true)
    try {
      const res = (await ctx.rpc('openapi.import', {
        groups: openapiParsed.groups,
        entries: openapiParsed.entries
      })) as { created: number }
      setOpenapiOpen(false)
      setOpenapiParsed(null)
      setOpenapiText('')
      setOpenapiUrl('')
      await reload()
      ctx.notify.success(t('已导入 {created} 个接口', { created: res.created }))
    } catch (err) {
      ctx.notify.error(t('导入失败：') + errText(err))
    } finally {
      setOpenapiBusy(false)
    }
  }

  const editRequest = async (name: string, groupId?: string) => {
    if (!editing || editingBusy) return
    if (name === editing.name && groupId === editing.groupId) {
      setEditing(null)
      return
    }
    setEditingBusy(true)
    try {
      const next = await ctx.rpc('request.edit', { id: editing.id, name, groupId }) as ApiRequestEntry[]
      setData((prev) => prev ? { ...prev, requests: next } : prev)
      if (groupId) expandAncestors(groupId)
      setEditing(null)
      ctx.notify.success(t('已保存'))
    } catch (err) {
      ctx.notify.error(t('保存失败：') + errText(err))
    } finally {
      setEditingBusy(false)
    }
  }

  const saveGroup = async () => {
    try {
      const next = (await ctx.rpc('group.save', {
        ...(groupDialog.id ? { id: groupDialog.id } : {}),
        name: groupDialog.name,
        ...(groupDialog.parentId ? { parentId: groupDialog.parentId } : {})
      })) as ApiData['groups']
      setData((prev) => (prev ? { ...prev, groups: next } : prev))
      if (!groupDialog.id && groupDialog.parentId) expandAncestors(groupDialog.parentId)
      setGroupDialog({ open: false, name: '' })
      ctx.notify.success(t('分组已保存'))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const confirmGroupDelete = async () => {
    const target = pendingGroupDelete
    if (!target) return
    const alsoRequests = deleteGroupRequests
    const fallbackName =
      (target.parentId && groups.find((g) => g.id === target.parentId)?.name) ?? t('未分组')
    setPendingGroupDelete(null)
    setDeleteGroupRequests(false)
    try {
      const res = (await ctx.rpc('group.delete', {
        id: target.id,
        deleteRequests: alsoRequests
      })) as { groups: ApiGroup[]; requests: ApiRequestEntry[] }
      setData((prev) =>
        prev ? { ...prev, groups: res.groups, requests: res.requests } : prev
      )
      ctx.notify.success(
        alsoRequests
          ? t('已删除分组「{name}」：组内及子分组的请求已一并删除', { name: target.name })
          : t('已删除分组「{name}」：组内及子分组的请求已移到「{fallback}」', {
              name: target.name,
              fallback: fallbackName
            })
      )
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const confirmDeleteRequest = async () => {
    const target = deleteRequestTarget
    if (!target) return
    setDeleteRequestTarget(null)
    try {
      const next = (await ctx.rpc('request.delete', { id: target.id })) as ApiRequestEntry[]
      setData((prev) => (prev ? { ...prev, requests: next } : prev))
      ctx.notify.success(t('已删除'))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const duplicateRequest = async (r: ApiRequestEntry) => {
    const displayName = r.name || requestNameOf(r.method, r.url)
    try {
      const list = (await ctx.rpc('request.save', {
        request: { ...r, id: '', name: t('{name} 副本', { name: displayName }) }
      })) as ApiRequestEntry[]
      setData((prev) => (prev ? { ...prev, requests: list } : prev))
      ctx.notify.success(t('已复制'))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const clearHistory = async () => {
    try {
      await ctx.rpc('history.clear')
      setData((prev) => (prev ? { ...prev, history: [] } : prev))
      ctx.notify.success(t('历史记录已清空'))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const deleteHistoryEntry = async (entry: ApiHistoryEntry) => {
    try {
      const list = (await ctx.rpc('history.delete', { id: entry.id })) as ApiHistoryEntry[]
      setData((prev) => (prev ? { ...prev, history: list } : prev))
      ctx.notify.success(t('已删除'))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  // ---------- 分组树 / 搜索 / 拖拽重排 ----------

  const tree = useMemo(() => buildApiTree(groups, requests), [groups, requests])
  const searching = search.trim().length > 0
  const filtered = useMemo(() => filterApiTree(tree, search), [tree, search])
  const visibleTree = searching ? filtered.tree : tree
  /** 完整的块结构（拖拽落点计算一律用它，与显示行的展开状态无关） */
  const blocks = useMemo(() => flattenApiBlocks(tree), [tree])

  const toggleGroup = (id: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** 展开某分组的整条父链（让新建 / 移动后的分组立刻可见） */
  const expandAncestors = (gid?: string): void => {
    if (!gid) return
    const byId = new Map(groups.map((g) => [g.id, g]))
    const chain: string[] = []
    let cur: ApiGroup | undefined = byId.get(gid)
    const seen = new Set<string>()
    while (cur && !seen.has(cur.id)) {
      chain.push(cur.id)
      seen.add(cur.id)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    if (chain.length) {
      setCollapsed((prev) => {
        const next = new Set(prev)
        for (const id of chain) next.delete(id)
        return next
      })
    }
  }

  /** 把调整后的块结构整体写回（分组顺序 + 请求归属一次提交） */
  const commit = async (next: ApiBlock[]): Promise<void> => {
    const groupOrder: ApiGroup[] = []
    const seen = new Set<string>()
    for (const b of next) {
      if (!b.groupId || seen.has(b.groupId)) continue
      seen.add(b.groupId)
      const g = groups.find((x) => x.id === b.groupId)
      if (g) groupOrder.push(g)
    }
    for (const g of groups) {
      if (!seen.has(g.id)) groupOrder.push(g)
    }
    try {
      const res = (await ctx.rpc('arrange', {
        groups: groupOrder.map((g) => ({ id: g.id, parentId: g.parentId })),
        requests: next.flatMap((b) => b.items.map((r) => ({ id: r.id, groupId: b.groupId })))
      })) as { groups: ApiGroup[]; requests: ApiRequestEntry[] }
      setData((prev) =>
        prev ? { ...prev, groups: res.groups, requests: res.requests } : prev
      )
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  /** 请求拖拽落点：插到目标请求前 / 后；`targetId` 为空时追加到目标分组末尾 */
  const dropRequest = (
    dragId: string,
    targetId: string | null,
    targetGroupId: string | undefined,
    after: boolean
  ): void => {
    const next = blocks.map((b) => ({ groupId: b.groupId, items: [...b.items] }))
    const from = next.findIndex((b) => b.items.some((r) => r.id === dragId))
    if (from < 0) return
    const at0 = next[from].items.findIndex((r) => r.id === dragId)
    const [moved] = next[from].items.splice(at0, 1)
    if (targetId) {
      const blk = next.findIndex((b) => b.items.some((r) => r.id === targetId))
      if (blk >= 0) {
        const at = next[blk].items.findIndex((r) => r.id === targetId)
        next[blk].items.splice(at + (after ? 1 : 0), 0, moved)
        void commit(next)
        return
      }
    }
    const blk = next.findIndex((b) => b.groupId === targetGroupId)
    if (blk < 0) return
    next[blk].items.push(moved)
    if (targetGroupId) expandAncestors(targetGroupId)
    void commit(next)
  }

  /** 分组拖拽落点：移到目标分组前 / 后（整棵子树一起走） */
  const dropGroup = (dragId: string, targetGroupId: string, after: boolean): void => {
    const next = blocks.map((b) => ({ groupId: b.groupId, items: [...b.items] }))
    const from = next.findIndex((b) => b.groupId === dragId)
    if (from < 0) return
    const subtree = subtreeOfGroups(groups, dragId)
    let runLen = 1
    while (
      from + runLen < next.length &&
      next[from + runLen].groupId &&
      subtree.has(next[from + runLen].groupId!)
    ) {
      runLen += 1
    }
    const run = next.splice(from, runLen)
    let to = next.findIndex((b) => b.groupId === targetGroupId)
    if (to < 0) return
    if (after) to += 1
    const firstGroup = next.findIndex((b) => b.groupId)
    if (firstGroup >= 0 && to < firstGroup) to = firstGroup
    next.splice(to, 0, ...run)
    void commit(next)
  }

  /** 把一条请求移出到「未分组」（只改该条的归属，其余顺序不动） */
  const moveOutOfGroup = (request: ApiRequestEntry): void => {
    const next = blocks.map((b) => ({ groupId: b.groupId, items: [...b.items] }))
    const source = next.findIndex((b) => b.items.some((r) => r.id === request.id))
    if (source <= 0) return
    const at = next[source].items.findIndex((r) => r.id === request.id)
    const [moved] = next[source].items.splice(at, 1)
    next[0].items.push(moved)
    void commit(next)
  }

  const confirmMoveGroup = async (): Promise<void> => {
    const target = moveTarget
    if (!target) return
    const parentId = moveParent === TOP_GROUP ? undefined : moveParent
    setMoveTarget(null)
    if (parentId === target.parentId) return
    try {
      const nextGroups = groups.map((g) =>
        g.id === target.id ? { ...g, parentId } : g
      )
      const res = (await ctx.rpc('arrange', {
        groups: nextGroups.map((g) => ({ id: g.id, parentId: g.parentId })),
        requests: requests.map((r) => ({ id: r.id, groupId: r.groupId }))
      })) as { groups: ApiGroup[]; requests: ApiRequestEntry[] }
      setData((prev) =>
        prev ? { ...prev, groups: res.groups, requests: res.requests } : prev
      )
      if (parentId) expandAncestors(parentId)
      ctx.notify.success(
        parentId
          ? t('已移动「{name}」到所选分组下', { name: target.name })
          : t('已移动「{name}」到顶级分组', { name: target.name })
      )
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  /** 分组下拉选项（「移动到…」排掉自身与自己的子树；新建/重命名排掉自身子树） */
  const groupParentOptions = useMemo(() => {
    const skip = groupDialog.id ? subtreeOfGroups(groups, groupDialog.id) : undefined
    return buildGroupOptions(groups, skip)
  }, [groups, groupDialog.id])

  const moveOptions = useMemo(() => {
    const skip = moveTarget ? subtreeOfGroups(groups, moveTarget.id) : undefined
    return buildGroupOptions(groups, skip)
  }, [groups, moveTarget])

  const groupSelectItems: Record<string, string> = {
    [TOP_GROUP]: t('顶级分组'),
    ...Object.fromEntries(groupParentOptions.map((o) => [o.id, o.name]))
  }

  const moveSelectItems: Record<string, string> = {
    [TOP_GROUP]: t('顶级分组'),
    ...Object.fromEntries(moveOptions.map((o) => [o.id, o.name]))
  }

  const pendingSubtreeRequestCount = pendingGroupDelete
    ? countSubtreeRequests(groups, requests, pendingGroupDelete.id)
    : 0

  /** 正在拖的是组内请求：清单末尾的「移出分组」落区只在此时展开 */
  const draggingRequestInGroup = useMemo(() => {
    if (!dragging || dragging.kind !== 'request') return false
    const req = requests.find((r) => r.id === dragging.id)
    return Boolean(req?.groupId && groups.some((g) => g.id === req.groupId))
  }, [dragging, requests, groups])

  const renderRequestRow = (r: ApiRequestEntry, hasGroup: boolean): ReactNode => (
    <ApiRequestRow
      key={r.id}
      t={t}
      request={r}
      hasGroup={hasGroup}
      dragDisabled={searching}
      dragging={dragging}
      getDragPayload={getDragPayload}
      onDragStart={beginDrag}
      onDragEnd={endDrag}
      onOpen={() => openRequest(r)}
      onEdit={() => setEditing(r)}
      onDuplicate={() => void duplicateRequest(r)}
      onMoveOut={() => moveOutOfGroup(r)}
      onDelete={() => setDeleteRequestTarget(r)}
      onDropRequest={dropRequest}
      onDropGroup={dropGroup}
    />
  )

  const renderGroupNode = (node: ApiGroupNode): ReactNode => {
    const group = node.group
    const isEmpty = node.items.length === 0 && node.children.length === 0
    const isExpanded = searching || !collapsed.has(group.id)
    return (
      <div key={group.id} className="flex flex-col gap-0.5">
        <ApiGroupRow
          t={t}
          group={group}
          expanded={isExpanded}
          isEmpty={isEmpty}
          collapsible={!searching && !isEmpty}
          dragDisabled={searching}
          dragging={dragging}
          getDragPayload={getDragPayload}
          onDragStart={beginDrag}
          onDragEnd={endDrag}
          onToggle={() => toggleGroup(group.id)}
          onAddRequest={() => {
            openNewRequest(group.id)
            expandAncestors(group.id)
          }}
          onNewSub={() => {
            setGroupDialog({ open: true, parentId: group.id, name: '' })
            expandAncestors(group.id)
          }}
          onMove={() => {
            setMoveParent(group.parentId ?? TOP_GROUP)
            setMoveTarget(group)
          }}
          onRename={() =>
            setGroupDialog({
              open: true,
              id: group.id,
              parentId: group.parentId,
              name: group.name
            })
          }
          onDelete={() => {
            setDeleteGroupRequests(false)
            setPendingGroupDelete(group)
          }}
          onDropRequest={dropRequest}
          onDropGroup={dropGroup}
        />
        {!isEmpty && (
          <div
            className={TREE_COLLAPSE}
            style={{ gridTemplateRows: isExpanded ? '1fr' : '0fr' }}
            inert={!isExpanded}
          >
            <div className={cn(SUB_TREE, 'min-h-0 overflow-hidden')}>
              {node.children.map(renderGroupNode)}
              {node.items.map((r) => renderRequestRow(r, true))}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-auto no-scrollbar px-2">
        {/* 顶部搜索行：与主机侧栏逐像素同构（搜索框吃剩余宽度 + 新建 / 更多两颗图标钮） */}
        <div className="mb-1 flex h-9 shrink-0 items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <SearchField size="xs" className="px-0 py-0">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('搜索请求')}
                aria-label={t('搜索请求')}
              />
            </SearchField>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('新建')}
                title={t('新建')}
                className={HEADER_ICON}
              >
                <Plus className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => openNewRequest()}>
                <Plus className="size-3.5" />
                {t('新建请求')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openNewWs()}>
                <Cable className="size-3.5" />
                {t('新建 WebSocket')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setGroupDialog({ open: true, name: '' })}>
                <FolderPlus className="size-3.5" />
                {t('新建分组')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setCurlOpen(true)}>
                <FileJson className="size-3.5" />
                {t('导入 cURL')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setOpenapiOpen(true)}>
                <FileCode2 className="size-3.5" />
                {t('导入 OpenAPI')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* 请求区：flex: 1 吃掉历史记录组之外的全部高度，自己内部滚动 */}
        <div
          data-sidebar-group-content=""
          className="flex min-h-0 flex-1 flex-col overflow-auto no-scrollbar pb-2"
          style={{ flex: '1 1 0', minHeight: FILL_MIN_HEIGHT }}
        >
          {loading && !data ? (
            <SidebarRowsSkeleton rows={2} />
          ) : (
            <div className="flex flex-col gap-0.5">
              {searching && filtered.total === 0 ? (
                <div className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">
                  {t('没有匹配的请求')}
                </div>
              ) : (
                <>
                  {visibleTree.roots.map(renderGroupNode)}
                  {visibleTree.ungrouped.map((r) => renderRequestRow(r, false))}
                </>
              )}
              <UngroupedDropZone
                active={!searching && draggingRequestInGroup}
                label={t('拖到此处移出分组')}
                getDragPayload={getDragPayload}
                onDropRequest={(id) => dropRequest(id, null, undefined, false)}
              />
            </div>
          )}
        </div>

        {/* 历史记录：贴底、默认收起，标题行可拖动改高度（与「已归档」会话组同款） */}
        <ApiHistoryGroup
          t={t}
          history={history}
          open={historyOpen}
          onToggle={() => setHistoryOpen((v) => !v)}
          height={historyHeight}
          onHeight={setHistoryHeight}
          onOpenEntry={openHistory}
          onDeleteEntry={(entry) => void deleteHistoryEntry(entry)}
          onClearHistory={() => void clearHistory()}
        />
      </div>

      <SaveRequestDialog
        ctx={ctx}
        editing
        open={!!editing}
        onOpenChange={(open) => { if (!open && !editingBusy) setEditing(null) }}
        groups={groups}
        defaultName={editing?.name ?? ''}
        defaultGroupId={editing?.groupId}
        saving={editingBusy}
        onConfirm={editRequest}
      />

      <Dialog open={curlOpen} onOpenChange={setCurlOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('导入 cURL')}</DialogTitle>
            <DialogDescription>
              {t('粘贴浏览器「Copy as cURL」得到的命令，解析后保存为请求。')}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            variant="muted"
            className="min-h-[min(10rem,20dvh)] min-w-0 overflow-y-auto font-mono text-xs"
            value={curlText}
            placeholder="curl 'https://api.example.com/users' -H 'Accept: application/json'"
            onChange={(e) => setCurlText(e.target.value)}
          />
          <DialogFooter>
            <Button variant="ghost" data-dialog-dismiss="" onClick={() => setCurlOpen(false)}>
              {t('取消')}
            </Button>
            <Button disabled={!curlText.trim()} onClick={() => void submitCurl()}>
              {t('解析并保存')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={openapiOpen}
        onOpenChange={(open: boolean) => {
          setOpenapiOpen(open)
          if (!open) setOpenapiParsed(null)
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('导入 OpenAPI / Swagger')}</DialogTitle>
            <DialogDescription>
              {t('支持 OpenAPI 3.x 与 Swagger 2.0 的 JSON / YAML。')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto">
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void pickOpenapiFile()}>
                {t('选择文件')}
              </Button>
              <Input
                variant="muted"
                className="h-8 flex-1 text-xs"
                value={openapiUrl}
                placeholder={t('或输入规格地址（https://…/openapi.json）')}
                onChange={(e) => setOpenapiUrl(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={openapiBusy}
                onClick={() => void fetchOpenapiUrl()}
              >
                {openapiBusy ? <Spinner className="size-3.5" /> : t('读取')}
              </Button>
            </div>
            <Textarea
              variant="muted"
              className="min-h-[min(9rem,18dvh)] min-w-0 overflow-y-auto font-mono text-xs"
              value={openapiText}
              placeholder={t('也可以直接粘贴 JSON / YAML 规格内容')}
              onChange={(e) => {
                setOpenapiText(e.target.value)
                if (openapiParsed) setOpenapiParsed(null)
              }}
            />
            <div className="flex items-center gap-2">
              <Button size="xs" variant="outline" onClick={() => parseOpenapi(openapiText)}>
                {t('解析文本')}
              </Button>
              {openapiParsed && (
                <span className="text-xs text-muted-foreground">
                  {t('{format} · {length} 个接口', {
                    format: openapiParsed.format,
                    length: openapiParsed.entries.length
                  })}
                  {t('{length} 个分组', { length: openapiParsed.groups.length })}
                </span>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" data-dialog-dismiss="" onClick={() => setOpenapiOpen(false)}>
              {t('取消')}
            </Button>
            <Button disabled={!openapiParsed || openapiBusy} onClick={() => void confirmOpenapi()}>
              {openapiBusy ? <Spinner className="size-3.5" /> : t('导入')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 新建 / 重命名分组：只有新建时才有「上级分组」这一项（重命名不改层级，层级靠拖拽 / 移动到…） */}
      <Dialog
        open={groupDialog.open}
        onOpenChange={(open: boolean) => setGroupDialog((prev) => ({ ...prev, open }))}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {groupDialog.id
                ? t('重命名分组')
                : groupDialog.parentId
                  ? t('新建子分组')
                  : t('新建分组')}
            </DialogTitle>
            <DialogDescription>{t('请求按分组归类显示在侧边栏。')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Input
              variant="muted"
              autoFocus
              value={groupDialog.name}
              placeholder={t('分组名称')}
              onChange={(e) =>
                setGroupDialog((prev) => ({ ...prev, name: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveGroup()
              }}
            />
            {!groupDialog.id && (
              <Select
                value={groupDialog.parentId || TOP_GROUP}
                items={groupSelectItems}
                onValueChange={(value: string) =>
                  setGroupDialog((prev) => ({
                    ...prev,
                    parentId: value === TOP_GROUP ? undefined : value
                  }))
                }
              >
                <SelectTrigger variant="muted" className="w-full">
                  <SelectValue placeholder={t('顶级分组')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TOP_GROUP}>{t('顶级分组')}</SelectItem>
                  {groupParentOptions.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      <span style={{ paddingLeft: o.depth * 12 }}>{o.name}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <DialogFooter>
            <Button
              data-dialog-dismiss=""
              variant="ghost"
              onClick={() => setGroupDialog({ open: false, name: '' })}
            >
              {t('取消')}
            </Button>
            <Button disabled={!groupDialog.name.trim()} onClick={() => void saveGroup()}>
              {t('保存')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除分组：二次确认 +「是否连组内请求一起删」（不勾 = 组内请求上移一级，不丢数据） */}
      <Dialog
        open={pendingGroupDelete !== null}
        onOpenChange={(open: boolean) => {
          if (!open) {
            setPendingGroupDelete(null)
            setDeleteGroupRequests(false)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('删除分组「{name}」？', { name: pendingGroupDelete?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>
              {pendingSubtreeRequestCount > 0
                ? t('它的子分组会一并删除。组内及子分组共有 {count} 个请求。', {
                    count: pendingSubtreeRequestCount
                  })
                : t('它的子分组会一并删除。组内没有请求。')}
            </DialogDescription>
          </DialogHeader>
          {pendingSubtreeRequestCount > 0 && (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={deleteGroupRequests}
                onCheckedChange={(v) => setDeleteGroupRequests(v === true)}
              />
              {t('同时删除组内（含子分组）的请求')}
            </label>
          )}
          <DialogFooter>
            <Button
              data-dialog-dismiss=""
              autoFocus
              variant="ghost"
              onClick={() => {
                setPendingGroupDelete(null)
                setDeleteGroupRequests(false)
              }}
            >
              {t('取消')}
            </Button>
            <Button variant="destructive" onClick={() => void confirmGroupDelete()}>
              {deleteGroupRequests ? t('删除分组与组内请求') : t('仅删除分组')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除请求：二次确认 */}
      <Dialog
        open={deleteRequestTarget !== null}
        onOpenChange={(open: boolean) => {
          if (!open) setDeleteRequestTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('删除请求？')}</DialogTitle>
            <DialogDescription>
              {deleteRequestTarget
                ? t('「{name}」会从列表里移除。已经打开的标签不受影响。', {
                    name:
                      deleteRequestTarget.name ||
                      requestNameOf(deleteRequestTarget.method, deleteRequestTarget.url)
                  })
                : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              data-dialog-dismiss=""
              variant="ghost"
              onClick={() => setDeleteRequestTarget(null)}
            >
              {t('取消')}
            </Button>
            <Button variant="destructive" onClick={() => void confirmDeleteRequest()}>
              {t('删除')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 移动到…：多级树下光靠拖拽不好「一步到顶级 / 到很深的组」，留一个显式入口 */}
      <Dialog open={moveTarget !== null} onOpenChange={(open: boolean) => !open && setMoveTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('移动分组「{name}」', { name: moveTarget?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>{t('整棵子树一起移动。')}</DialogDescription>
          </DialogHeader>
          <Select value={moveParent} items={moveSelectItems} onValueChange={setMoveParent}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder={t('顶级分组')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TOP_GROUP}>{t('顶级分组')}</SelectItem>
              {moveOptions.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  <span style={{ paddingLeft: o.depth * 12 }}>{o.name}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button data-dialog-dismiss="" variant="ghost" onClick={() => setMoveTarget(null)}>
              {t('取消')}
            </Button>
            <Button onClick={() => void confirmMoveGroup()}>{t('移动')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export { SidebarSurface }
