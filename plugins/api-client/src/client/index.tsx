export { messages } from '../locales'
/**
 * 「接口请求」插件的前端半。
 *
 * 三个面：
 * - `sidebar`：活动栏入口里的侧边栏（分组树 + 历史记录 + 新建 / 导入）；
 * - `request`：HTTP 请求编辑页（Params / Headers / Body / Response）；
 * - `ws`：WebSocket 调试页（经插件级 WS 端点中继，支持自定义握手头与跳过 TLS 校验）。
 *
 * 构建：`node scripts/build-plugin-client.mjs plugins/api-client`。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@fizz/ui/badge'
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
import { ScrollArea } from '@fizz/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { Switch } from '@fizz/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { Textarea } from '@fizz/ui/textarea'
import MonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { parseOpenApiSpec, type OpenApiImportResult } from './openapi-import'
import {
  BODY_TYPES,
  bodyLanguageOf,
  buildSendRequest,
  bytesToBase64,
  contentTypeForBodyType,
  contentTypeOf,
  emptyFormField,
  emptyHeader,
  formatBody,
  formatBytes,
  isBlankHeader,
  isFormContentType,
  isRowEnabled,
  methodClass,
  METHODS,
  normalizeFormFields,
  normalizeHeaders,
  pairsToHeaders,
  parseCurl,
  parseQueryParams,
  relTime,
  requestNameOf,
  serializeParams,
  setContentType,
  tidyFormRows,
  tidyHeaderRows,
  withQuery
} from './client-utils'
import type {
  ApiBodyType,
  ApiData,
  ApiFormField,
  ApiHeaderPair,
  ApiHistoryEntry,
  ApiHttpResponse,
  ApiRequestEntry,
  WsEvent
} from '../shared/types'

declare const __FIZZ_HOST__: any

/** 响应面板高度占比的默认值与上下限（拖动分隔条时按此范围夹取） */
const RES_RATIO_DEFAULT = 0.45
const RES_RATIO_MIN = 0.15
const RES_RATIO_MAX = 0.8
/** 请求构造区至少保留的高度（px）：只卡比例的话窗口一矮仍能把请求区压成 0 */
const MIN_REQ_PANE_H = 120

function HostIcon({ name, className }: { name: string; className?: string }) {
  const C = __FIZZ_HOST__?.icons?.[name]
  if (!C) return null
  return <C className={className} />
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function useApiData(ctx: any, live: boolean) {
  const [data, setData] = useState<ApiData | null>(null)
  const [loading, setLoading] = useState(true)
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx

  const reload = useCallback(async () => {
    try {
      const next = await ctxRef.current.rpc('data.get')
      setData(next as ApiData)
    } catch (err) {
      ctxRef.current.notify.error(t("读取接口数据失败：") + errText(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
    if (!live) return
    const unsubscribe = ctxRef.current.subscribe('data-changed', () => {
      void reload()
    })
    return unsubscribe
  }, [live, reload])

  return { data, loading, reload, setData }
}

function buildGroupOptions(groups: Array<{ id: string; name: string; parentId?: string }>) {
  const children = new Map<string | undefined, typeof groups>()
  for (const g of groups) {
    const key = g.parentId || undefined
    const list = children.get(key) ?? []
    list.push(g)
    children.set(key, list)
  }
  const out: Array<{ id: string; label: string }> = []
  const walk = (parentId: string | undefined, depth: number) => {
    for (const g of children.get(parentId) ?? []) {
      out.push({ id: g.id, label: `${depth ? '—'.repeat(depth) + ' ' : ''}${g.name}` })
      walk(g.id, depth + 1)
    }
  }
  walk(undefined, 0)
  return out
}

function flattenRequests(requests: ApiRequestEntry[], groupId: string | undefined) {
  return requests.filter((r) => (r.groupId || undefined) === groupId)
}

// ---------- 通用键值表 ----------

function KeyValueTable({
  t,
  rows,
  onChange,
  keyPlaceholder = t("名称"),
  valuePlaceholder = t("值")
}: {
  t: (key: string, vars?: Record<string, string | number>) => string
  rows: ApiHeaderPair[]
  onChange: (rows: ApiHeaderPair[]) => void
  keyPlaceholder?: string
  valuePlaceholder?: string
}) {
  const list = rows.length ? rows : [emptyHeader()]
  const update = (next: ApiHeaderPair[]) => onChange(tidyHeaderRows(next))
  return (
    <div className="flex flex-col gap-1.5">
      {list.map((row, idx) => (
        <div key={idx} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="size-3.5 shrink-0 accent-primary"
            checked={isRowEnabled(row)}
            title={t("启用 / 停用")}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r)))
            }
          />
          <Input variant="muted"
            className="h-7 flex-1 font-mono text-xs"
            value={row.key}
            placeholder={keyPlaceholder}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
            }
          />
          <Input variant="muted"
            className="h-7 flex-1 font-mono text-xs"
            value={row.value}
            placeholder={valuePlaceholder}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
            }
          />
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("删除这一行")}
            onClick={() => update(list.filter((_, i) => i !== idx))}
          >
            <HostIcon name="X" className="size-3" />
          </Button>
        </div>
      ))}
    </div>
  )
}

function FormFieldTable({
  rows,
  onChange,
  ctx
}: {
  rows: ApiFormField[]
  onChange: (rows: ApiFormField[]) => void
  ctx: any
}) {
  const list = rows.length ? rows : [emptyFormField()]
  const update = (next: ApiFormField[]) => onChange(tidyFormRows(next))
  const pickFor = async (idx: number) => {
    try {
      const files = await ctx.pickFiles()
      const file = files?.[0]
      if (!file) return
      update(
        list.map((r, i) =>
          i === idx
            ? {
                ...r,
                isFile: true,
                fileName: file.name,
                value: file.name,
                dataBase64: bytesToBase64(file.data)
              }
            : r
        )
      )
    } catch (err) {
      ctx.notify.error(t("选择文件失败：") + errText(err))
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      {list.map((row, idx) => (
        <div key={idx} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="size-3.5 shrink-0 accent-primary"
            checked={isRowEnabled(row)}
            title={t("启用 / 停用")}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r)))
            }
          />
          <Input variant="muted"
            className="h-7 w-36 shrink-0 font-mono text-xs"
            value={row.key}
            placeholder={t("字段名")}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
            }
          />
          <Button
            size="xs"
            variant="outline"
            className="shrink-0"
            title={t("切换字段类型")}
            onClick={() =>
              update(
                list.map((r, i) =>
                  i === idx
                    ? r.isFile
                      ? { ...r, isFile: false, fileName: undefined, dataBase64: undefined }
                      : { ...r, isFile: true, value: '', fileName: undefined, dataBase64: undefined }
                    : r
                )
              )
            }
          >
            {row.isFile ? t("文件") : t("文本")}
          </Button>
          {row.isFile ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <Input variant="muted"
                className="h-7 flex-1 text-xs"
                value={row.fileName || row.value || ''}
                placeholder={t("未选择文件")}
                readOnly
              />
              <Button size="xs" variant="outline" className="shrink-0" onClick={() => void pickFor(idx)}>{' '}{t("选择文件")}{' '}</Button>
            </div>
          ) : (
            <Input variant="muted"
              className="h-7 flex-1 font-mono text-xs"
              value={row.value}
              placeholder={t("值")}
              onChange={(e) =>
                update(list.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
              }
            />
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("删除这一行")}
            onClick={() => update(list.filter((_, i) => i !== idx))}
          >
            <HostIcon name="X" className="size-3" />
          </Button>
        </div>
      ))}
    </div>
  )
}

// ---------- 侧边栏 ----------

function SidebarSurface({ ctx }: { ctx: any }) {
  const t = ctx.i18n.t
  const { data, loading, reload, setData } = useApiData(ctx, true)
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const [curlOpen, setCurlOpen] = useState(false)
  const [curlText, setCurlText] = useState('')

  const [openapiOpen, setOpenapiOpen] = useState(false)
  const [openapiText, setOpenapiText] = useState('')
  const [openapiUrl, setOpenapiUrl] = useState('')
  const [openapiParsed, setOpenapiParsed] = useState<OpenApiImportResult | null>(null)
  const [openapiError, setOpenapiError] = useState('')
  const [openapiBusy, setOpenapiBusy] = useState(false)

  const [groupDialog, setGroupDialog] = useState<{
    open: boolean
    id?: string
    parentId?: string
    name: string
  }>({ open: false, name: '' })

  const [deleteDialog, setDeleteDialog] = useState<{
    open: boolean
    kind: 'group' | 'request'
    id: string
    name: string
    deleteRequests?: boolean
  } | null>(null)

  const groups = data?.groups ?? []
  const requests = data?.requests ?? []
  const history = data?.history ?? []

  const openNewRequest = () =>
    ctx.openView({
      surfaceId: 'request',
      params: { draft: Date.now() },
      label: t("新建请求"),
      title: t("新建请求")
    })

  const openNewWs = () =>
    ctx.openView({
      surfaceId: 'ws',
      params: { draft: Date.now() },
      label: t("新建 WebSocket"),
      title: t("WebSocket 调试")
    })

  const openRequest = (r: ApiRequestEntry) => {
    const label = r.name || requestNameOf(r.method, r.url) || t("接口请求")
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
      ctx.notify.success(t("已从 cURL 导入"))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const parseOpenapi = (text: string) => {
    setOpenapiError('')
    try {
      const parsed = parseOpenApiSpec(text, t)
      setOpenapiParsed(parsed)
    } catch (err) {
      setOpenapiParsed(null)
      setOpenapiError(errText(err))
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
      setOpenapiError(errText(err))
    }
  }

  const fetchOpenapiUrl = async () => {
    if (!openapiUrl.trim()) {
      setOpenapiError(t("请填写规格地址"))
      return
    }
    setOpenapiBusy(true)
    setOpenapiError('')
    try {
      const res = (await ctx.rpc('openapi.fetch', { url: openapiUrl.trim() })) as { text: string }
      setOpenapiText(res.text)
      parseOpenapi(res.text)
    } catch (err) {
      setOpenapiParsed(null)
      setOpenapiError(errText(err))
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
      ctx.notify.success(t("已导入 {created} 个接口", { created: res.created }))
    } catch (err) {
      ctx.notify.error(t("导入失败：") + errText(err))
    } finally {
      setOpenapiBusy(false)
    }
  }

  const saveGroup = async () => {
    try {
      const next = (await ctx.rpc('group.save', {
        ...(groupDialog.id ? { id: groupDialog.id } : {}),
        name: groupDialog.name,
        ...(groupDialog.parentId ? { parentId: groupDialog.parentId } : {})
      })) as ApiData['groups']
      if (data) setData({ ...data, groups: next })
      setGroupDialog({ open: false, name: '' })
      ctx.notify.success(t("分组已保存"))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const confirmDelete = async () => {
    if (!deleteDialog) return
    try {
      if (deleteDialog.kind === 'group') {
        const res = (await ctx.rpc('group.delete', {
          id: deleteDialog.id,
          deleteRequests: deleteDialog.deleteRequests === true
        })) as { groups: ApiData['groups']; requests: ApiRequestEntry[] }
        if (data) setData({ ...data, groups: res.groups, requests: res.requests })
      } else {
        const next = (await ctx.rpc('request.delete', { id: deleteDialog.id })) as ApiRequestEntry[]
        if (data) setData({ ...data, requests: next })
      }
      setDeleteDialog(null)
      ctx.notify.success(t("已删除"))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const clearHistory = async () => {
    try {
      await ctx.rpc('history.clear')
      if (data) setData({ ...data, history: [] })
      ctx.notify.success(t("历史记录已清空"))
    } catch (err) {
      ctx.notify.error(errText(err))
    }
  }

  const filterText = search.trim().toLowerCase()
  const matches = (r: ApiRequestEntry) =>
    !filterText ||
    (r.name || '').toLowerCase().includes(filterText) ||
    r.url.toLowerCase().includes(filterText) ||
    r.method.toLowerCase().includes(filterText)

  const childrenByParent = useMemo(() => {
    const map = new Map<string | undefined, ApiData['groups']>()
    for (const g of groups) {
      const key = g.parentId || undefined
      const list = map.get(key) ?? []
      list.push(g)
      map.set(key, list)
    }
    return map
  }, [groups])

  const renderRequestRow = (r: ApiRequestEntry, depth: number) => (
    <div
      key={r.id}
      className="group flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs hover:bg-muted"
      style={{ paddingLeft: 6 + depth * 12 }}
      onClick={() => openRequest(r)}
    >
      <span
        className={cn('w-9 shrink-0 font-mono text-[10px] font-semibold', methodClass(r.method))}
      >
        {r.method}
      </span>
      <span className="min-w-0 flex-1 truncate text-foreground">
        {r.name || requestNameOf(r.method, r.url)}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        title={t("删除请求")}
        onClick={(e) => {
          e.stopPropagation()
          setDeleteDialog({
            open: true,
            kind: 'request',
            id: r.id,
            name: r.name || requestNameOf(r.method, r.url)
          })
        }}
      >
        <HostIcon name="Trash2" className="size-3" />
      </Button>
    </div>
  )

  const renderGroup = (group: ApiData['groups'][number], depth: number): any => {
    const children = childrenByParent.get(group.id) ?? []
    const items = flattenRequests(requests, group.id).filter(matches)
    const isCollapsed = collapsed.has(group.id)
    const visibleChildren = children.filter((child) => {
      if (!filterText) return true
      const stack = [child]
      while (stack.length) {
        const g = stack.pop()!
        if (flattenRequests(requests, g.id).some(matches)) return true
        stack.push(...(childrenByParent.get(g.id) ?? []))
      }
      return false
    })
    if (filterText && !items.length && !visibleChildren.length) return null
    return (
      <div key={group.id}>
        <div
          className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs hover:bg-muted"
          style={{ paddingLeft: 4 + depth * 12 }}
        >
          <button
            type="button"
            className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            onClick={() =>
              setCollapsed((prev) => {
                const next = new Set(prev)
                if (next.has(group.id)) next.delete(group.id)
                else next.add(group.id)
                return next
              })
            }
          >
            <HostIcon
              name="ChevronDown"
              className={cn('size-3 transition-transform', isCollapsed && '-rotate-90')}
            />
          </button>
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{group.name}</span>
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("新建子分组")}
            onClick={() =>
              setGroupDialog({ open: true, parentId: group.id, name: '' })
            }
          >
            <HostIcon name="Plus" className="size-3" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("重命名")}
            onClick={() =>
              setGroupDialog({
                open: true,
                id: group.id,
                parentId: group.parentId,
                name: group.name
              })
            }
          >
            <HostIcon name="Settings" className="size-3" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("删除分组")}
            onClick={() =>
              setDeleteDialog({
                open: true,
                kind: 'group',
                id: group.id,
                name: group.name,
                deleteRequests: false
              })
            }
          >
            <HostIcon name="Trash2" className="size-3" />
          </Button>
        </div>
        {!isCollapsed && (
          <div>
            {visibleChildren.map((child) => renderGroup(child, depth + 1))}
            {items.map((r) => renderRequestRow(r, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const topGroups = childrenByParent.get(undefined) ?? []
  const ungrouped = flattenRequests(requests, undefined).filter(matches)

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="flex flex-col gap-2 border-b p-2">
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" className="gap-1" onClick={openNewRequest}>
            <HostIcon name="Plus" className="size-3" />{' '}{t("新建请求")}{' '}</Button>
          <Button size="xs" variant="outline" onClick={openNewWs}>
            WebSocket
          </Button>
          <Button size="xs" variant="outline" onClick={() => setCurlOpen(true)}>{' '}{t("导入 cURL")}{' '}</Button>
          <Button size="xs" variant="outline" onClick={() => setOpenapiOpen(true)}>{' '}{t("导入 OpenAPI")}{' '}</Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setGroupDialog({ open: true, name: '' })}
          >{' '}{t("新建分组")}{' '}</Button>
        </div>
        <Input variant="muted"
          className="h-7 text-xs"
          value={search}
          placeholder={t("搜索请求…")}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-1">
        {loading && !data ? (
          <div className="flex items-center justify-center py-6">
            <Spinner className="size-4 text-muted-foreground" />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div>
              <div className="flex items-center justify-between px-1.5 py-1">
                <span className="text-xs font-medium text-muted-foreground">{' '}{t("请求（{length}）", { length: requests.length })}{' '}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                {topGroups.map((g) => renderGroup(g, 0))}
                {ungrouped.map((r) => renderRequestRow(r, 0))}
                {!requests.length && (
                  <div className="px-2 py-3 text-xs text-muted-foreground">{' '}{t("还没有保存的请求。点「新建请求」或从 cURL / OpenAPI 导入。")}{' '}</div>
                )}
                {requests.length > 0 &&
                  !topGroups.length &&
                  !ungrouped.length && (
                    <div className="px-2 py-3 text-xs text-muted-foreground">{t("没有匹配的请求")}</div>
                  )}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between px-1.5 py-1">
                <span className="text-xs font-medium text-muted-foreground">{' '}{t("历史记录（{length}）", { length: history.length })}{' '}</span>
                {history.length > 0 && (
                  <Button size="icon-xs" variant="ghost" title={t("清空历史")} onClick={() => void clearHistory()}>
                    <HostIcon name="Trash2" className="size-3" />
                  </Button>
                )}
              </div>
              <div className="flex flex-col gap-0.5">
                {history.map((h) => (
                  <div
                    key={h.id}
                    className="flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs hover:bg-muted"
                    onClick={() => openHistory(h)}
                  >
                    <span
                      className={cn(
                        'w-9 shrink-0 font-mono text-[10px] font-semibold',
                        methodClass(h.method)
                      )}
                    >
                      {h.method}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-foreground">{h.url}</span>
                    <span
                      className="shrink-0 font-mono text-[10px]"
                      style={{
                        color: h.status && h.status < 400 ? 'var(--color-emerald-500, #10b981)' : 'var(--destructive, #ef4444)'
                      }}
                    >
                      {h.status || 'ERR'}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {relTime(h.at, t)}
                    </span>
                  </div>
                ))}
                {!history.length && (
                  <div className="px-2 py-3 text-xs text-muted-foreground">{t("还没有请求历史")}</div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <Dialog open={curlOpen} onOpenChange={setCurlOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("导入 cURL")}</DialogTitle>
            <DialogDescription>{t("粘贴浏览器「Copy as cURL」得到的命令，解析后保存为请求。")}</DialogDescription>
          </DialogHeader>
          <Textarea variant="muted"
            className="min-h-40 font-mono text-xs"
            value={curlText}
            placeholder="curl 'https://api.example.com/users' -H 'Accept: application/json'"
            onChange={(e) => setCurlText(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCurlOpen(false)}>{' '}{t("取消")}{' '}</Button>
            <Button disabled={!curlText.trim()} onClick={() => void submitCurl()}>{' '}{t("解析并保存")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={openapiOpen}
        onOpenChange={(open: boolean) => {
          setOpenapiOpen(open)
          if (!open) {
            setOpenapiParsed(null)
            setOpenapiError('')
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("导入 OpenAPI / Swagger")}</DialogTitle>
            <DialogDescription>{t("支持 OpenAPI 3.x 与 Swagger 2.0 的 JSON / YAML。")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void pickOpenapiFile()}>{' '}{t("选择文件")}{' '}</Button>
              <Input variant="muted"
                className="h-8 flex-1 text-xs"
                value={openapiUrl}
                placeholder={t("或输入规格地址（https://…/openapi.json）")}
                onChange={(e) => setOpenapiUrl(e.target.value)}
              />
              <Button size="sm" variant="outline" disabled={openapiBusy} onClick={() => void fetchOpenapiUrl()}>
                {openapiBusy ? <Spinner className="size-3.5" /> : t("读取")}
              </Button>
            </div>
            <Textarea variant="muted"
              className="min-h-36 font-mono text-xs"
              value={openapiText}
              placeholder={t("也可以直接粘贴 JSON / YAML 规格内容")}
              onChange={(e) => {
                setOpenapiText(e.target.value)
                if (openapiParsed) setOpenapiParsed(null)
              }}
            />
            <div className="flex items-center gap-2">
              <Button size="xs" variant="outline" onClick={() => parseOpenapi(openapiText)}>{' '}{t("解析文本")}{' '}</Button>
              {openapiError && (
                <span className="min-w-0 flex-1 truncate text-xs text-destructive" title={openapiError}>
                  {openapiError}
                </span>
              )}
              {openapiParsed && (
                <span className="text-xs text-muted-foreground">
                  {t("{format} · {length} 个接口", { format: openapiParsed.format, length: openapiParsed.entries.length })}
                  {t("{length} 个分组", { length: openapiParsed.groups.length })}{' '}</span>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpenapiOpen(false)}>{' '}{t("取消")}{' '}</Button>
            <Button disabled={!openapiParsed || openapiBusy} onClick={() => void confirmOpenapi()}>
              {openapiBusy ? <Spinner className="size-3.5" /> : t("导入")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={groupDialog.open}
        onOpenChange={(open: boolean) => setGroupDialog((prev) => ({ ...prev, open }))}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{groupDialog.id ? t("重命名分组") : groupDialog.parentId ? t("新建子分组") : t("新建分组")}</DialogTitle>
            <DialogDescription>{t("请求按分组归类显示在侧边栏。")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="api-group-name">{t("分组名称")}</Label>
              <Input variant="muted"
                id="api-group-name"
                value={groupDialog.name}
                placeholder={t("例如：用户中心")}
                onChange={(e) => setGroupDialog((prev) => ({ ...prev, name: e.target.value }))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{t("父分组")}</Label>
              <Select
                value={groupDialog.parentId || '__none__'}
                onValueChange={(value: string) =>
                  setGroupDialog((prev) => ({
                    ...prev,
                    parentId: value === '__none__' ? undefined : value
                  }))
                }
              >
                <SelectTrigger variant="muted" className="w-full">
                  <SelectValue placeholder={t("顶级分组")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("顶级分组")}</SelectItem>
                  {buildGroupOptions(groups.filter((g) => g.id !== groupDialog.id)).map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupDialog({ open: false, name: '' })}>{' '}{t("取消")}{' '}</Button>
            <Button disabled={!groupDialog.name.trim()} onClick={() => void saveGroup()}>{' '}{t("保存")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deleteDialog?.open)}
        onOpenChange={(open: boolean) => {
          if (!open) setDeleteDialog(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {deleteDialog?.kind === 'group' ? t("删除分组") : t("删除请求")}
            </DialogTitle>
            <DialogDescription>
              {deleteDialog?.kind === 'group'
                ? t("确定删除分组「{name}」？", { name: deleteDialog.name })
                : t("确定删除请求「{name}」？", { name: deleteDialog?.name })}
            </DialogDescription>
          </DialogHeader>
          {deleteDialog?.kind === 'group' && (
            <div className="flex items-center gap-2">
              <Switch
                id="api-delete-group-requests"
                checked={deleteDialog.deleteRequests === true}
                onCheckedChange={(checked: boolean) =>
                  setDeleteDialog((prev) =>
                    prev ? { ...prev, deleteRequests: checked } : prev
                  )
                }
              />
              <Label htmlFor="api-delete-group-requests">{t("同时删除子树里的请求")}</Label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialog(null)}>{' '}{t("取消")}{' '}</Button>
            <Button variant="destructive" onClick={() => void confirmDelete()}>{' '}{t("删除")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------- HTTP 请求页 ----------

function RequestSurface({ ctx }: { ctx: any }) {
  const t = ctx.i18n.t
  const params = ctx.params ?? {}
  const { data } = useApiData(ctx, false)

  const [initialized, setInitialized] = useState(false)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [groupId, setGroupId] = useState<string | undefined>(undefined)
  const [method, setMethod] = useState('GET')
  const [url, setUrl] = useState('')
  const [headers, setHeaders] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [paramsRows, setParamsRows] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [bodyType, setBodyType] = useState<ApiBodyType>('raw')
  const [body, setBody] = useState('')
  const [urlencoded, setUrlencoded] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [formFields, setFormFields] = useState<ApiFormField[]>([emptyFormField()])
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty

  const [response, setResponse] = useState<ApiHttpResponse | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [formatJson, setFormatJson] = useState(true)
  const [respTab, setRespTab] = useState('body')
  const [saving, setSaving] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const confirmResolveRef = useRef<((ok: boolean) => void) | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveGroupId, setSaveGroupId] = useState<string | undefined>(undefined)
  const [saveName, setSaveName] = useState('')
  const [resRatio, setResRatio] = useState(RES_RATIO_DEFAULT)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const reqRowRef = useRef<HTMLDivElement | null>(null)
  const sendIdRef = useRef('')
  const cancelledRef = useRef(false)
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const initialIdsRef = useRef<Set<string>>(new Set())

  const markDirty = () => setDirty(true)

  // 初始化：只做一次
  useEffect(() => {
    if (!data || initialized) return
    initialIdsRef.current = new Set(data.requests.map((r) => r.id))
    const requestId = typeof params.requestId === 'string' ? params.requestId : ''
    const historyId = typeof params.historyId === 'string' ? params.historyId : ''
    if (requestId) {
      const req = data.requests.find((r) => r.id === requestId)
      if (req) {
        setSavedId(req.id)
        setName(req.name)
        setGroupId(req.groupId)
        setMethod(req.method || 'GET')
        setUrl(req.url)
        setHeaders(normalizeHeaders(req.headers))
        setParamsRows(tidyHeaderRows(parseQueryParams(req.url).length ? parseQueryParams(req.url) : [emptyHeader()]))
        setBodyType(req.bodyType ?? 'raw')
        setBody(req.body ?? '')
        setUrlencoded(normalizeHeaders(req.bodyUrlencoded))
        setFormFields(normalizeFormFields(req.bodyFormFields))
      }
    } else if (historyId) {
      const entry = data.history.find((h) => h.id === historyId)
      if (entry) {
        setMethod(entry.method || 'GET')
        setUrl(entry.url)
        setHeaders(normalizeHeaders(entry.headers))
        setParamsRows(tidyHeaderRows(parseQueryParams(entry.url).length ? parseQueryParams(entry.url) : [emptyHeader()]))
        setBodyType(entry.bodyType ?? 'raw')
        setBody(entry.body ?? '')
        setUrlencoded(normalizeHeaders(entry.bodyUrlencoded))
        setFormFields(normalizeFormFields(entry.bodyFormFields))
      }
    }
    setInitialized(true)
  }, [data, initialized, params.requestId, params.historyId])

  // 标题
  useEffect(() => {
    if (!initialized) return
    const title = name.trim() || requestNameOf(method, url) || t("接口请求")
    ctxRef.current.setTitle(title)
  }, [initialized, name, method, url])

  // 关闭守卫
  useEffect(() => {
    if (!initialized) return
    ctxRef.current.setCloseGuard(async () => {
      if (!dirtyRef.current) return true
      return await new Promise<boolean>((resolve) => {
        confirmResolveRef.current = resolve
        setConfirmOpen(true)
      })
    })
    return () => ctxRef.current.setCloseGuard(null)
  }, [initialized])

  const resolveConfirm = (ok: boolean) => {
    setConfirmOpen(false)
    const resolve = confirmResolveRef.current
    confirmResolveRef.current = null
    resolve?.(ok)
  }

  const changeBodyType = (next: ApiBodyType) => {
    setBodyType(next)
    markDirty()
    if (next === 'none') return
    const canonical = contentTypeForBodyType(next)
    const current = contentTypeOf(headers)
    if (canonical && (!current.trim() || isFormContentType(current))) {
      setHeaders((prev) => setContentType(prev, canonical))
    } else if (!canonical && isFormContentType(current)) {
      setHeaders((prev) => setContentType(prev, 'application/json'))
    }
  }

  const onUrlChange = (next: string) => {
    setUrl(next)
    const parsed = parseQueryParams(next)
    setParamsRows(tidyHeaderRows(parsed.length ? parsed : [emptyHeader()]))
    markDirty()
  }

  const applyParams = (next: ApiHeaderPair[]) => {
    const tidy = tidyHeaderRows(next)
    setParamsRows(tidy)
    setUrl((prev) => withQuery(prev, serializeParams(tidy)))
    markDirty()
  }

  const saveRequest = async () => {
    if (saving) return
    setSaving(true)
    try {
      const list = (await ctxRef.current.rpc('request.save', {
        request: {
          id: savedId ?? '',
          name: name.trim(),
          method,
          url: url.trim(),
          headers,
          body,
          bodyType,
          bodyUrlencoded: urlencoded,
          bodyFormFields: formFields,
          protocol: 'http',
          ...(groupId ? { groupId } : { groupId: '' })
        }
      })) as ApiRequestEntry[]
      let created: ApiRequestEntry | undefined
      if (savedId) created = list.find((r) => r.id === savedId)
      else created = list.find((r) => !initialIdsRef.current.has(r.id))
      if (created) {
        setSavedId(created.id)
        initialIdsRef.current.add(created.id)
      }
      setDirty(false)
      ctxRef.current.notify.success(t("已保存"))
    } catch (err) {
      ctxRef.current.notify.error(t("保存失败：") + errText(err))
    } finally {
      setSaving(false)
    }
  }

  const openSaveDialog = () => {
    setSaveName(name.trim() || requestNameOf(method, url))
    setSaveGroupId(groupId)
    setSaveOpen(true)
  }

  const confirmSaveDialog = async () => {
    setName(saveName)
    setGroupId(saveGroupId)
    setSaveOpen(false)
    // 让 state 先落到闭包里再保存：直接传值更稳
    setSaving(true)
    try {
      const list = (await ctxRef.current.rpc('request.save', {
        request: {
          id: savedId ?? '',
          name: saveName.trim(),
          method,
          url: url.trim(),
          headers,
          body,
          bodyType,
          bodyUrlencoded: urlencoded,
          bodyFormFields: formFields,
          protocol: 'http',
          ...(saveGroupId ? { groupId: saveGroupId } : { groupId: '' })
        }
      })) as ApiRequestEntry[]
      let created: ApiRequestEntry | undefined
      if (savedId) created = list.find((r) => r.id === savedId)
      else created = list.find((r) => !initialIdsRef.current.has(r.id))
      if (created) {
        setSavedId(created.id)
        initialIdsRef.current.add(created.id)
      }
      setDirty(false)
      ctxRef.current.notify.success(t("已保存"))
    } catch (err) {
      ctxRef.current.notify.error(t("保存失败：") + errText(err))
    } finally {
      setSaving(false)
    }
  }

  const send = async () => {
    if (sending) return
    const trimmed = url.trim()
    if (!trimmed) {
      setError(t("请填写请求地址"))
      return
    }
    setSending(true)
    setError(null)
    setResponse(null)
    const sendId = crypto.randomUUID()
    sendIdRef.current = sendId
    cancelledRef.current = false
    let res: ApiHttpResponse | null = null
    try {
      res = (await ctxRef.current.rpc('http.send', {
        sendId,
        request: buildSendRequest({
          method,
          url: trimmed,
          headers,
          bodyType,
          body,
          urlencoded,
          formFields
        })
      })) as ApiHttpResponse
    } catch (err) {
      setError(errText(err))
      ctxRef.current.notify.error(t("请求失败：") + errText(err))
    } finally {
      setSending(false)
      sendIdRef.current = ''
      if (cancelledRef.current) {
        cancelledRef.current = false
        setError(t("请求已取消"))
        ctxRef.current.notify.info(t("请求已取消"))
      } else if (res) {
        setResponse(res)
        if (res.error) ctxRef.current.notify.error(t("请求失败：") + res.error)
        void ctxRef.current
          .rpc('history.add', {
            entry: {
              id: crypto.randomUUID(),
              method,
              url: trimmed,
              headers,
              body,
              bodyType,
              bodyUrlencoded: urlencoded,
              bodyFormFields: formFields,
              status: res.status,
              statusText: res.statusText,
              timeMs: res.timeMs,
              at: Date.now()
            }
          })
          .catch(() => undefined)
      }
    }
  }

  const cancelSend = () => {
    const id = sendIdRef.current
    if (!id) return
    cancelledRef.current = true
    void ctxRef.current.rpc('http.abort', { sendId: id }).catch(() => undefined)
  }

  const onKeyDown = (e: any) => {
    const mod = e.ctrlKey || e.metaKey
    if (!mod) return
    if (e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (sending || saving) return
      void saveRequest()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (sending) cancelSend()
      else void send()
    }
  }

  const respContentType = useMemo(() => {
    if (!response) return ''
    const key = Object.keys(response.headers).find((k) => k.toLowerCase() === 'content-type')
    return key ? response.headers[key] : ''
  }, [response])

  /**
   * 拖动分隔条调整响应面板高度。
   *
   * 高度按页面根容器高度换算成比例（窗口缩放后仍正确）；上限由「请求构造区至少留
   * MIN_REQ_PANE_H」反推，避免把请求区压成 0。指针管线复用宿主的 `useDragResize`
   * （touch-action + 幂等收尾），手机上也能拖。
   */
  const startResize = useDragResize<{ total: number; startRatio: number; maxRatio: number }>({
    axis: 'y',
    onStart: () => {
      const rootRect = rootRef.current?.getBoundingClientRect()
      const rowRect = reqRowRef.current?.getBoundingClientRect()
      if (!rootRect || !rowRect || rootRect.height <= 0) return null
      const total = rootRect.height
      const fixedAbove = rowRect.bottom - rootRect.top
      return {
        total,
        startRatio: resRatio,
        maxRatio: Math.min(
          RES_RATIO_MAX,
          Math.max(RES_RATIO_MIN, (total - fixedAbove - MIN_REQ_PANE_H) / total)
        )
      }
    },
    // 向上拖（deltaY 为负）= 响应区变高
    onMove: (deltaY, drag) =>
      setResRatio(
        Math.min(drag.maxRatio, Math.max(RES_RATIO_MIN, drag.startRatio - deltaY / drag.total))
      )
  })

  const displayBody = response
    ? formatBody(response.body, respContentType, formatJson)
    : ''

  const bodyLang = bodyLanguageOf(contentTypeOf(headers))
  const groupOptions = buildGroupOptions(data?.groups ?? [])

  const copyResponse = () => {
    if (!response) return
    void navigator.clipboard?.writeText(response.body)
    ctxRef.current.notify.success(t("已复制响应体"))
  }

  const saveResponse = async () => {
    if (!response) return
    try {
      const saved = await ctxRef.current.saveFile(
        'response.txt',
        new TextEncoder().encode(response.body)
      )
      if (saved) ctxRef.current.notify.success(t("响应已保存"))
    } catch (err) {
      ctxRef.current.notify.error(t("保存失败：") + errText(err))
    }
  }

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-background" onKeyDown={onKeyDown}>
      <div className="flex flex-col gap-2 border-b p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input variant="muted"
            className="h-8 w-40 text-sm"
            value={name}
            placeholder={t("请求名称")}
            onChange={(e) => {
              setName(e.target.value)
              markDirty()
            }}
          />
          <Select
            value={groupId || '__none__'}
            onValueChange={(value: string) => {
              setGroupId(value === '__none__' ? undefined : value)
              markDirty()
            }}
          >
            <SelectTrigger variant="muted" className="h-8 w-40">
              <SelectValue placeholder={t("未分组")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">{t("未分组")}</SelectItem>
              {groupOptions.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void saveRequest()}>
            {saving ? <Spinner className="size-3.5" /> : t("保存")}
          </Button>
          {dirty && <span className="text-xs text-muted-foreground">{t("未保存")}</span>}
          <div className="flex-1" />
          {savedId && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                ctxRef.current.openView({
                  surfaceId: 'ws',
                  params: { draft: Date.now() },
                  label: t("WebSocket 调试"),
                  title: t("WebSocket 调试")
                })
              }
            >{' '}{t("WebSocket 调试")}{' '}</Button>
          )}
        </div>
        <div ref={reqRowRef} className="flex items-center gap-2">
          <Select value={method} onValueChange={(v: string) => { setMethod(v); markDirty() }}>
            <SelectTrigger variant="muted" className="h-8 w-24 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {METHODS.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input variant="muted"
            className="h-8 flex-1 font-mono text-xs"
            value={url}
            placeholder="https://api.example.com/users?id=1"
            onChange={(e) => onUrlChange(e.target.value)}
          />
          {sending ? (
            <Button size="sm" variant="destructive" className="gap-1" onClick={cancelSend}>
              <HostIcon name="Square" className="size-3.5" />{' '}{t("取消")}{' '}</Button>
          ) : (
            <Button size="sm" className="gap-1" onClick={() => void send()}>
              <HostIcon name="Play" className="size-3.5" />{' '}{t("发送")}{' '}</Button>
          )}
        </div>
        {error && <div className="text-xs text-destructive">{error}</div>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
        <Tabs defaultValue="params" className="flex min-h-0 flex-1 flex-col gap-2">
          <TabsList className="w-fit shrink-0">
            <TabsTrigger value="params">Params</TabsTrigger>
            <TabsTrigger value="headers">Headers</TabsTrigger>
            <TabsTrigger value="body">Body</TabsTrigger>
          </TabsList>
          <TabsContent value="params" className="min-h-0 flex-1 overflow-auto">
            <KeyValueTable
              t={t}
              rows={paramsRows}
              onChange={applyParams}
              keyPlaceholder={t("参数名")}
              valuePlaceholder={t("参数值")}
            />
          </TabsContent>
          <TabsContent value="headers" className="min-h-0 flex-1 overflow-auto">
            <KeyValueTable
              t={t}
              rows={headers}
              onChange={(next) => {
                setHeaders(next)
                markDirty()
              }}
              keyPlaceholder={t("Header 名称")}
              valuePlaceholder={t("Header 值")}
            />
          </TabsContent>
          <TabsContent value="body" className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
            <div className="flex shrink-0 flex-wrap gap-1.5">
              {BODY_TYPES.map((item) => (
                <Button
                  key={item.value}
                  size="xs"
                  variant={bodyType === item.value ? 'default' : 'outline'}
                  onClick={() => changeBodyType(item.value)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
            {bodyType === 'none' && (
              <div className="py-6 text-center text-xs text-muted-foreground">{t("该请求不发送请求体")}</div>
            )}
            {bodyType === 'raw' && (
              <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
                <MonacoEditor
                  value={body}
                  language={bodyLang}
                  onChange={(value: string) => {
                    setBody(value)
                    markDirty()
                  }}
                  showHeader
                />
              </div>
            )}
            {bodyType === 'x-www-form-urlencoded' && (
              <KeyValueTable
                t={t}
              t={t}
                rows={urlencoded}
                onChange={(next) => {
                  setUrlencoded(next)
                  markDirty()
                }}
                keyPlaceholder={t("字段名")}
                valuePlaceholder={t("字段值")}
              />
            )}
            {bodyType === 'form-data' && (
              <FormFieldTable
                rows={formFields}
                ctx={ctx}
                onChange={(next) => {
                  setFormFields(next)
                  markDirty()
                }}
              />
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* 拖拽条：调整响应面板高度（触摸安全指针管线走宿主 useDragResize） */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("调整响应面板高度")}
        className="group/resize relative z-20 -my-2 h-4 shrink-0 cursor-row-resize touch-none select-none [-webkit-touch-callout:none] sm:-my-1 sm:h-2"
        title={t("拖动调整响应面板高度")}
        onPointerDown={startResize}
      >
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border transition-colors group-hover/resize:bg-primary/40" />
      </div>

      <div
        className="flex shrink-0 flex-col overflow-hidden border-t bg-background"
        style={{ height: `${Math.round(resRatio * 100)}%` }}
      >
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          {response && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setRespTab('body')}
                className={cn(
                  'flex flex-col items-center gap-1.5 text-sm transition-colors',
                  respTab === 'body'
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <span>{t("响应体")}</span>
                <span
                  aria-hidden
                  style={{
                    width: 16,
                    height: 2,
                    borderRadius: 9999,
                    background: respTab === 'body' ? 'var(--primary)' : 'transparent'
                  }}
                />
              </button>
              <button
                type="button"
                onClick={() => setRespTab('headers')}
                className={cn(
                  'flex flex-col items-center gap-1.5 text-sm transition-colors',
                  respTab === 'headers'
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <span>{t("响应头（{length}）", { length: Object.keys(response.headers).length })}</span>
                <span
                  aria-hidden
                  style={{
                    width: 16,
                    height: 2,
                    borderRadius: 9999,
                    background: respTab === 'headers' ? 'var(--primary)' : 'transparent'
                  }}
                />
              </button>
            </div>
          )}
          {sending && <Spinner className="size-3.5 text-muted-foreground" />}
          {response && (
            <>
              <Badge
                variant={response.ok ? 'secondary' : 'destructive'}
                className="font-mono"
              >
                {response.status || 'ERR'} {response.statusText}
              </Badge>
              <span className="text-xs text-muted-foreground">{response.timeMs} ms</span>
              <span className="text-xs text-muted-foreground">
                {formatBytes(new TextEncoder().encode(response.body).length)}
              </span>
              <div className="flex-1" />
              <Button
                size="xs"
                variant={formatJson ? 'default' : 'outline'}
                onClick={() => setFormatJson((v) => !v)}
              >{' '}{t("格式化")}{' '}</Button>
              <Button size="xs" variant="outline" onClick={copyResponse}>{' '}{t("复制")}{' '}</Button>
              <Button size="xs" variant="outline" onClick={() => void saveResponse()}>{' '}{t("保存")}{' '}</Button>
            </>
          )}
          {response?.error && (
            <span className="w-full truncate text-xs text-destructive" title={response.error}>
              {response.error}
            </span>
          )}
        </div>
        {!response ? (
          <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
            {sending ? t("请求中…") : t("发送请求后在这里查看响应")}
          </div>
        ) : respTab === 'headers' ? (
          <div className="min-h-0 flex-1 overflow-auto p-3">
            <div className="flex flex-col gap-1 font-mono text-xs">
              {Object.entries(response.headers).map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <span className="w-48 shrink-0 text-muted-foreground">{k}</span>
                  <span className="min-w-0 flex-1 break-all text-foreground">{v}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-hidden">
            <MonacoEditor
              value={displayBody}
              language={bodyLanguageOf(respContentType)}
              readOnly
              showHeader={false}
            />
          </div>
        )}
      </div>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("保存请求")}</DialogTitle>
            <DialogDescription>{t("保存到分组后可在侧边栏里再次打开。")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="api-request-save-name">{t("请求名称")}</Label>
              <Input variant="muted"
                id="api-request-save-name"
                value={saveName}
                placeholder={t("留空则显示为「方法 + 地址」")}
                onChange={(e) => setSaveName(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{t("分组")}</Label>
              <Select
                value={saveGroupId || '__none__'}
                onValueChange={(value: string) =>
                  setSaveGroupId(value === '__none__' ? undefined : value)
                }
              >
                <SelectTrigger variant="muted" className="w-full">
                  <SelectValue placeholder={t("未分组")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("未分组")}</SelectItem>
                  {groupOptions.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>{' '}{t("取消")}{' '}</Button>
            <Button disabled={saving} onClick={() => void confirmSaveDialog()}>{' '}{t("保存")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmOpen}
        onOpenChange={(open: boolean) => {
          if (!open) resolveConfirm(false)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("有未保存的修改")}</DialogTitle>
            <DialogDescription>{t("关闭后未保存的修改会丢失。")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => resolveConfirm(false)}>{' '}{t("继续编辑")}{' '}</Button>
            <Button
              variant="destructive"
              onClick={() => {
                resolveConfirm(true)
              }}
            >{' '}{t("不保存关闭")}{' '}</Button>
            <Button
              onClick={async () => {
                await saveRequest()
                resolveConfirm(true)
              }}
            >{' '}{t("保存并关闭")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------- WebSocket 调试页 ----------

interface WsLogEntry {
  id: string
  kind: 'send' | 'recv' | 'system' | 'error'
  text: string
  at: number
}

function formatWsPayload(encoding: 'text' | 'base64', data: string): string {
  if (encoding === 'base64') return `[base64] ${data}`
  const trimmed = data.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.stringify(JSON.parse(data), null, 2)
    } catch {
      return data
    }
  }
  return data
}

function WsSurface({ ctx }: { ctx: any }) {
  const t = ctx.i18n.t
  const params = ctx.params ?? {}
  const { data } = useApiData(ctx, false)

  const [initialized, setInitialized] = useState(false)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [groupId, setGroupId] = useState<string | undefined>(undefined)
  const [url, setUrl] = useState('')
  const [headers, setHeaders] = useState<ApiHeaderPair[]>([emptyHeader()])
  const [subprotocolsText, setSubprotocolsText] = useState('')
  const [rejectUnauthorized, setRejectUnauthorized] = useState(true)
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty
  const [saving, setSaving] = useState(false)

  const [status, setStatus] = useState<'idle' | 'connecting' | 'open' | 'closed'>('idle')
  const [log, setLog] = useState<WsLogEntry[]>([])
  const [messageText, setMessageText] = useState('')
  const [encoding, setEncoding] = useState<'text' | 'base64'>('text')
  const [tab, setTab] = useState('messages')
  const socketRef = useRef<any>(null)
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const initialIdsRef = useRef<Set<string>>(new Set())

  const appendLog = useCallback((kind: WsLogEntry['kind'], text: string) => {
    setLog((prev) => [...prev.slice(-499), { id: crypto.randomUUID(), kind, text, at: Date.now() }])
  }, [])

  useEffect(() => {
    if (!data || initialized) return
    initialIdsRef.current = new Set(data.requests.map((r) => r.id))
    const requestId = typeof params.requestId === 'string' ? params.requestId : ''
    if (requestId) {
      const req = data.requests.find((r) => r.id === requestId)
      if (req) {
        setSavedId(req.id)
        setName(req.name)
        setGroupId(req.groupId)
        setUrl(req.url)
        setHeaders(normalizeHeaders(req.headers))
        setSubprotocolsText((req.subprotocols ?? []).join(', '))
        setRejectUnauthorized(req.rejectUnauthorized !== false)
      }
    }
    setInitialized(true)
  }, [data, initialized, params.requestId])

  useEffect(() => {
    if (!initialized) return
    const title = name.trim() || url.trim() || t("WebSocket 调试")
    ctxRef.current.setTitle(title)
  }, [initialized, name, url])

  useEffect(() => {
    return () => {
      const socket = socketRef.current
      socketRef.current = null
      if (socket) {
        try {
          socket.send(JSON.stringify({ type: 'close', code: 1000, reason: t("页面关闭") }))
          socket.close()
        } catch {
          // 忽略
        }
      }
    }
  }, [])

  const subprotocols = () =>
    subprotocolsText
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)

  const saveRequest = async () => {
    if (saving) return
    setSaving(true)
    try {
      const list = (await ctxRef.current.rpc('request.save', {
        request: {
          id: savedId ?? '',
          name: name.trim(),
          method: 'WS',
          protocol: 'ws',
          url: url.trim(),
          headers,
          body: '',
          bodyType: 'none',
          bodyUrlencoded: [],
          bodyFormFields: [],
          subprotocols: subprotocols(),
          rejectUnauthorized,
          ...(groupId ? { groupId } : { groupId: '' })
        }
      })) as ApiRequestEntry[]
      const created = savedId
        ? list.find((r) => r.id === savedId)
        : list.find((r) => !initialIdsRef.current.has(r.id))
      if (created) {
        setSavedId(created.id)
        initialIdsRef.current.add(created.id)
      }
      setDirty(false)
      ctxRef.current.notify.success(t("已保存"))
    } catch (err) {
      ctxRef.current.notify.error(t("保存失败：") + errText(err))
    } finally {
      setSaving(false)
    }
  }

  const handleEvent = (ev: WsEvent) => {
    if (ev.type === 'open') {
      setStatus('open')
      appendLog('system', t("已连接{proto}{warn}", { proto: ev.protocol ? ` ${t("（子协议：{protocol}）", { protocol: ev.protocol })}` : '', warn: ev.warning ? `；${ev.warning}` : '' }))
    } else if (ev.type === 'message') {
      appendLog('recv', formatWsPayload(ev.encoding, ev.data))
    } else if (ev.type === 'close') {
      setStatus('closed')
      appendLog('system', t("连接已关闭（code {code}{reason}）", { code: ev.code, reason: ev.reason ? `，${ev.reason}` : '' }))
      socketRef.current = null
    } else if (ev.type === 'error') {
      appendLog('error', ev.message)
      ctxRef.current.notify.error(ev.message)
    }
  }

  const connect = () => {
    const target = url.trim()
    if (!target) {
      ctxRef.current.notify.warning(t("请填写 WebSocket 地址"))
      return
    }
    if (!/^wss?:\/\//i.test(target)) {
      ctxRef.current.notify.warning(t("地址需以 ws:// 或 wss:// 开头"))
      return
    }
    if (socketRef.current) {
      try {
        socketRef.current.close()
      } catch {
        // 忽略
      }
      socketRef.current = null
    }
    const connId = crypto.randomUUID()
    const socket = ctxRef.current.openSocket(`connId=${encodeURIComponent(connId)}`)
    socketRef.current = socket
    setStatus('connecting')
    appendLog('system', t("正在连接 {target} …", { target: target }))
    socket.onMessage((raw: any) => {
      const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
      try {
        const ev = JSON.parse(text) as WsEvent
        handleEvent(ev)
      } catch {
        // 非协议帧忽略
      }
    })
    socket.onClose(() => {
      if (socketRef.current === socket) {
        socketRef.current = null
        setStatus('closed')
        appendLog('system', t("中继连接已断开"))
      }
    })
    socket.send(
      JSON.stringify({
        type: 'connect',
        options: {
          url: target,
          headers: pairsToHeaders(headers),
          protocols: subprotocols(),
          rejectUnauthorized
        }
      })
    )
  }

  const disconnect = () => {
    const socket = socketRef.current
    if (!socket) return
    try {
      socket.send(JSON.stringify({ type: 'close', code: 1000, reason: t("用户断开") }))
      socket.close()
    } catch {
      // 忽略
    }
    socketRef.current = null
    setStatus('closed')
    appendLog('system', t("已断开连接"))
  }

  const sendMessage = () => {
    const socket = socketRef.current
    if (!socket || status !== 'open') {
      ctxRef.current.notify.warning(t("连接尚未就绪"))
      return
    }
    if (!messageText) return
    try {
      socket.send(
        JSON.stringify({
          type: 'send',
          data: messageText,
          encoding
        })
      )
      appendLog('send', formatWsPayload(encoding, messageText))
    } catch (err) {
      ctxRef.current.notify.error(t("发送失败：") + errText(err))
    }
  }

  const groupOptions = buildGroupOptions(data?.groups ?? [])
  const statusLabel =
    status === 'open' ? t("已连接") : status === 'connecting' ? t("连接中…") : status === 'closed' ? t("已断开") : t("未连接")

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex flex-col gap-2 border-b p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input variant="muted"
            className="h-8 w-40 text-sm"
            value={name}
            placeholder={t("连接名称")}
            onChange={(e) => {
              setName(e.target.value)
              setDirty(true)
            }}
          />
          <Select
            value={groupId || '__none__'}
            onValueChange={(value: string) => {
              setGroupId(value === '__none__' ? undefined : value)
              setDirty(true)
            }}
          >
            <SelectTrigger variant="muted" className="h-8 w-40">
              <SelectValue placeholder={t("未分组")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">{t("未分组")}</SelectItem>
              {groupOptions.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void saveRequest()}>
            {saving ? <Spinner className="size-3.5" /> : t("保存")}
          </Button>
          {dirty && <span className="text-xs text-muted-foreground">{t("未保存")}</span>}
          <div className="flex-1" />
          <Badge variant={status === 'open' ? 'secondary' : 'outline'}>{statusLabel}</Badge>
        </div>
        <div className="flex items-center gap-2">
          <Input variant="muted"
            className="h-8 flex-1 font-mono text-xs"
            value={url}
            placeholder="wss://echo.websocket.org"
            onChange={(e) => {
              setUrl(e.target.value)
              setDirty(true)
            }}
          />
          {status === 'open' || status === 'connecting' ? (
            <Button size="sm" variant="destructive" onClick={disconnect}>{' '}{t("断开")}{' '}</Button>
          ) : (
            <Button size="sm" className="gap-1" onClick={connect}>
              <HostIcon name="Play" className="size-3.5" />{' '}{t("连接")}{' '}</Button>
          )}
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-1.5">
          <TabsList className="h-7">
            <TabsTrigger value="messages">{t("消息")}</TabsTrigger>
            <TabsTrigger value="settings">{t("连接设置")}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="settings" className="min-h-0 flex-1 overflow-auto p-3">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t("握手请求头")}</span>
              <KeyValueTable
                t={t}
              t={t}
                rows={headers}
                onChange={(next) => {
                  setHeaders(next)
                  setDirty(true)
                }}
                keyPlaceholder={t("Header 名称")}
                valuePlaceholder={t("Header 值")}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="api-ws-protocols">{t("子协议（逗号分隔）")}</Label>
              <Input variant="muted"
                id="api-ws-protocols"
                className="h-8 font-mono text-xs"
                value={subprotocolsText}
                placeholder={t("例如：graphql-ws, graphql-transport-ws")}
                onChange={(e) => {
                  setSubprotocolsText(e.target.value)
                  setDirty(true)
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="api-ws-tls"
                checked={rejectUnauthorized}
                onCheckedChange={(checked: boolean) => {
                  setRejectUnauthorized(checked)
                  setDirty(true)
                }}
              />
              <Label htmlFor="api-ws-tls">{t("校验 TLS 证书（关闭后可连接 wss 自签证书）")}</Label>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="messages" className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-auto p-3">
            {!log.length ? (
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{' '}{t("连接后这里显示收发的消息")}{' '}</div>
            ) : (
              <div className="flex flex-col gap-2">
                {log.map((entry) => (
                  <div
                    key={entry.id}
                    className={cn(
                      'rounded-md border px-2 py-1.5 text-xs',
                      entry.kind === 'error' && 'border-destructive/40'
                    )}
                  >
                    <div className="mb-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                      <span
                        className={cn(
                          'font-medium',
                          entry.kind === 'send' && 'text-blue-500',
                          entry.kind === 'recv' && 'text-emerald-500',
                          entry.kind === 'error' && 'text-destructive'
                        )}
                      >
                        {entry.kind === 'send'
                          ? t("↑ 发送")
                          : entry.kind === 'recv'
                            ? t("↓ 接收")
                            : entry.kind === 'error'
                              ? t("错误")
                              : t("系统")}
                      </span>
                      <span>{new Date(entry.at).toLocaleTimeString()}</span>
                    </div>
                    <pre className="whitespace-pre-wrap break-all font-mono text-xs text-foreground">
                      {entry.text}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t p-3">
            <div className="flex items-center gap-2">
              <Select value={encoding} onValueChange={(v: string) => setEncoding(v as 'text' | 'base64')}>
                <SelectTrigger variant="muted" className="h-8 w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">{t("文本")}</SelectItem>
                  <SelectItem value="base64">Base64</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex-1" />
              <Button
                size="xs"
                variant="outline"
                disabled={!log.length}
                onClick={() => setLog([])}
              >{' '}{t("清空日志")}{' '}</Button>
            </div>
            <Textarea variant="muted"
              className="min-h-20 font-mono text-xs"
              value={messageText}
              placeholder={encoding === 'base64' ? t("输入 Base64 内容") : t("输入要发送的消息")}
              onChange={(e) => setMessageText(e.target.value)}
              onKeyDown={(e: any) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  sendMessage()
                }
              }}
            />
            <div className="flex justify-end">
              <Button size="sm" disabled={status !== 'open' || !messageText} onClick={sendMessage}>{' '}{t("发送")}{' '}</Button>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}

export function render(surfaceId: string, ctx: any) {
  if (surfaceId === 'sidebar') return <SidebarSurface ctx={ctx} />
  if (surfaceId === 'ws') return <WsSurface ctx={ctx} />
  return <RequestSurface ctx={ctx} />
}
