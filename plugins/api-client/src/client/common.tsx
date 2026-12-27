import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@fizz/ui/tooltip'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Cable,
  Eye,
  Globe,
  PencilLine,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { ApiData, ApiGroup, ApiProtocol } from '../shared/types'

declare const __FIZZ_HOST__: any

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
      ctxRef.current.notify.error(ctxRef.current.i18n.t("读取接口数据失败：") + errText(err))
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

/** 标签栏图标：按请求方法 / WebSocket 区分图标与配色（与请求行的方法色保持一致） */
const TAB_METHOD_ICONS: Record<string, { Icon: LucideIcon; className: string }> = {
  GET: { Icon: ArrowDownToLine, className: 'text-emerald-500' },
  POST: { Icon: ArrowUpFromLine, className: 'text-blue-500' },
  PUT: { Icon: RefreshCw, className: 'text-amber-500' },
  PATCH: { Icon: PencilLine, className: 'text-violet-500' },
  DELETE: { Icon: Trash2, className: 'text-destructive' },
  HEAD: { Icon: Eye, className: 'text-muted-foreground' },
  OPTIONS: { Icon: SlidersHorizontal, className: 'text-muted-foreground' }
}

/** 当前请求对应的标签图标：WS 固定用 Cable，其余按 HTTP 方法取图标 */
function requestTabIcon(method: string, protocol?: ApiProtocol): ReactNode {
  const key = protocol === 'ws' ? 'WS' : String(method || 'GET').toUpperCase()
  const entry =
    key === 'WS'
      ? { Icon: Cable, className: 'text-violet-500' }
      : (TAB_METHOD_ICONS[key] ?? { Icon: Globe, className: 'text-muted-foreground' })
  const Icon = entry.Icon
  return <Icon className={cn('size-3.5 shrink-0', entry.className)} aria-hidden />
}

/** 分组下拉选项（缩进反映层级；`skipIds` 里的分组连同子孙一起跳过，避免成环） */
function buildGroupOptions(groups: ApiGroup[], skipIds?: Set<string>) {
  const ids = new Set(groups.map((g) => g.id))
  const children = new Map<string | undefined, ApiGroup[]>()
  for (const g of groups) {
    const key = g.parentId && ids.has(g.parentId) ? g.parentId : undefined
    const list = children.get(key) ?? []
    list.push(g)
    children.set(key, list)
  }
  const out: Array<{ id: string; name: string; depth: number }> = []
  const walk = (parentId: string | undefined, depth: number) => {
    for (const g of children.get(parentId) ?? []) {
      if (skipIds?.has(g.id)) continue
      out.push({ id: g.id, name: g.name, depth })
      walk(g.id, depth + 1)
    }
  }
  walk(undefined, 0)
  return out
}

/** 顶部搜索行右侧的图标按钮：与主机侧栏逐像素同款 */
const HEADER_ICON =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8'

/** 行尾动作按钮的共用底板（与主机侧栏 RowAction 同一份） */
const ROW_ACTION =
  'rounded p-0.5 text-muted-foreground transition-[background-color,color,opacity] hover:bg-foreground/10 [@media(hover:none)]:p-1.5'

/** 行尾动作按钮的显形：平时透明，hover 所在行才浮现，触摸端常显 */
const ROW_ACTION_HIDDEN = cn(
  ROW_ACTION,
  'opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100'
)

/** 分组子树容器：缩进 + 左侧一条竖线（与主机侧栏一致） */
const SUB_TREE = 'ml-3.5 flex flex-col gap-0.5 border-l border-border pl-2.5'

/** 子树展开 / 收起动画：grid-template-rows 在 0fr 与 1fr 之间过渡 */
const TREE_COLLAPSE =
  'grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none'

/** 分组 Select 的「顶级分组」哨兵值（Base UI Select 不接受空字符串当 value） */
const TOP_GROUP = '__top__'

type T = (key: string, vars?: Record<string, string | number>) => string

interface DragPayload {
  kind: 'request' | 'group'
  id: string
}

const DND_MIME = 'application/x-fizz-api'

/** 历史记录组 / 请求区的最小高度（px）：与宿主侧栏内容组同一档 */
const FILL_MIN_HEIGHT = 96
/** 拖动标题行的位移死区（px）：没超过它就算点击，标题行同时是折叠按钮 */
const DRAG_THRESHOLD = 4
/** 拖动结束后吞掉紧跟 click 的时间窗（ms） */
const CLICK_SUPPRESS_MS = 300

/** 只有图标的按钮统一套它（与宿主 IconTip 同一套 Tooltip 原语） */
function IconTip({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

/** 拖拽落点指示线（行内绝对定位，顶边或底边） */
function DropLine({ after }: { after: boolean }) {
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-x-0.5 z-10 h-0.5 rounded bg-primary',
        after ? 'bottom-0' : 'top-0'
      )}
    />
  )
}

/**
 * 行拖放落点（原生 HTML5 DnD）：判定落在行的上半 / 下半决定插到前面还是后面。
 *
 * 载荷放在 SidebarSurface 的 ref 里（dragover 阶段读不到 dataTransfer 的内容）；
 * 行内动作按钮的点击一律 stopPropagation，别让拖拽起点吃掉点击。
 */
function useRowDrop(
  getDragPayload: () => DragPayload | null,
  canAccept: (payload: DragPayload) => boolean,
  onDrop: (payload: DragPayload, after: boolean) => void
) {
  const [over, setOver] = useState(false)
  const [after, setAfter] = useState(false)
  const afterRef = useRef(false)
  return {
    over,
    after,
    handlers: {
      onDragOver: (e: DragEvent<HTMLDivElement>) => {
        const payload = getDragPayload()
        if (!payload) return
        e.stopPropagation()
        if (!canAccept(payload)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const rect = e.currentTarget.getBoundingClientRect()
        const next = e.clientY > rect.top + rect.height / 2
        afterRef.current = next
        setOver(true)
        setAfter(next)
      },
      onDragLeave: (e: DragEvent<HTMLDivElement>) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setOver(false)
      },
      onDrop: (e: DragEvent<HTMLDivElement>) => {
        const payload = getDragPayload()
        if (!payload) return
        e.stopPropagation()
        if (!canAccept(payload)) return
        e.preventDefault()
        setOver(false)
        onDrop(payload, afterRef.current)
      }
    }
  }
}

export {
  HostIcon,
  requestTabIcon,
  errText,
  useApiData,
  buildGroupOptions,
  HEADER_ICON,
  ROW_ACTION,
  ROW_ACTION_HIDDEN,
  SUB_TREE,
  TREE_COLLAPSE,
  TOP_GROUP,
  DND_MIME,
  FILL_MIN_HEIGHT,
  DRAG_THRESHOLD,
  CLICK_SUPPRESS_MS,
  IconTip,
  DropLine,
  useRowDrop
}
export type { T, DragPayload }
