'use client'

/**
 * 插件**前端半**的运行时：拉源码 → 执行 → 拿到 `render`，并把宿主的模块表递进去。
 *
 * ## bundle 契约
 *
 * 插件的 `client.entry`（构建好的单文件 JS）顶层只做一件事：
 *
 * ```js
 * window.__FIZZ_PLUGIN__('redis', (host) => {
 *   const { React, ui, icons } = host
 *   return {
 *     render(surfaceId, ctx) {
 *       return React.createElement(ui.Button, { onClick: () => ctx.rpc('flush') }, 'Flush')
 *     }
 *   }
 * })
 * ```
 *
 * 用仓库的 `npm run build:plugins` 从项目源码（`client.tsx` / `package.json`）打包时，
 * 构建脚本会自动生成这层外壳，并把 `react` / `react/jsx-runtime` / `@fizz/ui/*` 等
 * import 映射到宿主模块表（见 `scripts/build-plugin-client.mjs`）。author 按普通
 * React 项目写 `import { useState } from 'react'` 即可，不需要手动写这段外壳。
 *
 * - 顶层**同步**注册（异步注册一律视为失败：宿主只等这一次 `new Function` 执行完）；
 * - `render` 每次渲染都会被调用，必须返回 ReactNode。它是**纯渲染**：宿主在自己的渲染
 *   函数里同步调它，所以**不能在 `render` 里调 hooks** —— hook 顺序会随面 / 版本切换而变。
 *   要状态就 `return React.createElement(YourSurface, ctx)`，hooks 写在那个组件里；
 * - `ctx.rpc(method, payload)` 是它拿数据的**唯一**通道（见 `packages/plugin/src/services/rpc.ts`）；
 * - `ctx.openView({ surfaceId, params })` 是它**开新标签**的唯一手段（侧栏 → 详情页）。
 *
 * ## 为什么是 `new Function` 而不是 `<script src>`
 *
 * desktop 的渲染进程没有 HTTP 端口（渲染端 ↔ 服务端只有 IPC 桥），`<script src>` 发不出去；
 * `<script>` 也带不了 `authorization` 头，开了鉴权就等于所有插件 UI 全白。
 * 三端共用一条 JSON 通道，所以只能把源码取回来自己执行。仓库里**没有任何 CSP**，不会被拦。
 *
 * ## React 单例
 *
 * 模块表里的 `React` 就是宿主那一份。插件 bundle 若自带一份 React，hooks 会在
 * 「自己那份 dispatcher 是 null」上直接炸 —— 这是刻意的：报错比「安静地画不出来」好查。
 * 构建脚本通过虚拟模块把 `import ... from 'react'` 指到宿主这份模块表，作者不用手写
 * `host.React`。
 */

import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as Recharts from 'recharts'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings2,
  Square,
  Trash2,
  X
} from 'lucide-react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle
} from '@fizz/ui/card'
import { DatePicker } from '@fizz/ui/date-picker'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Calendar, CalendarDayButton } from '@fizz/ui/calendar'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent
} from '@fizz/ui/chart'
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverPanelHeader,
  PopoverTitle,
  PopoverTrigger
} from '@fizz/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@fizz/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@fizz/ui/tooltip'
import { Progress } from '@fizz/ui/progress'
import { ScrollArea } from '@fizz/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { Separator } from '@fizz/ui/separator'
import {
  SettingsActionRow,
  SettingsChoiceList,
  SettingsChoiceSheet,
  SettingsDetailHeader,
  SettingsGroup,
  SettingsNavList,
  SettingsPage,
  SettingsRow,
  SettingsSectionGroup,
  SettingsSubpageHeader,
  SettingsSwitchRow,
  SettingsValueRow
} from '@fizz/ui/settings-navigation'
import { Skeleton } from '@fizz/ui/skeleton'
import { Spinner } from '@fizz/ui/spinner'
import { Switch } from '@fizz/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@fizz/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { Textarea } from '@fizz/ui/textarea'
import {
  Trace,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle
} from '@fizz/ui/trace'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { PluginClientI18n, PluginClientLanguage, PluginMessages } from '@fizz/agent-kit/shared/lib/plugin-i18n'
export type { PluginClientI18n } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import {
  registerPluginToolViews,
  unregisterPluginToolViews,
  type PluginToolViewMap
} from '@fizz/agent-kit/shared/lib/plugin-tool-views'
import MonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import type { WorkbenchSocket } from '@fizz/agent-client/host'

/** 插件常用图标（bundle 也可以自己打包 lucide，这里只是省事） */
const PLUGIN_ICONS = {
  AlertTriangle,
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings: Settings2,
  Square,
  Trash2,
  X
}

/** 传给插件 bundle 的模块表（**唯一**依赖来源，插件不该自带这些） */
export interface PluginClientHost {
  /** 宿主那份 React（含全部 hooks） */
  React: typeof React
  /** 宿主那份 ReactDOM（`createPortal` / `flushSync` 等；`react-dom` import 会映射到这里） */
  ReactDOM: typeof ReactDOM
  /** `React.createElement` 的别名，写起来短一点 */
  h: typeof React.createElement
  ui: {
    Badge: typeof Badge
    Button: typeof Button
    Card: typeof Card
    CardAction: typeof CardAction
    CardContent: typeof CardContent
    CardDescription: typeof CardDescription
    CardFooter: typeof CardFooter
    CardHeader: typeof CardHeader
    CardTitle: typeof CardTitle
    DatePicker: typeof DatePicker
    /**
     * 弹窗全套（radix + 宿主样式，Portal 到 `document.body`）。
     *
     * 为什么必须由宿主给：自绘遮罩会漏掉 focus trap / `Esc` / 滚动锁，
     * 而这些在一个 200px 宽的侧栏里出问题时最难查。
     */
    Dialog: typeof Dialog
    DialogClose: typeof DialogClose
    DialogContent: typeof DialogContent
    DialogDescription: typeof DialogDescription
    DialogFooter: typeof DialogFooter
    DialogHeader: typeof DialogHeader
    DialogTitle: typeof DialogTitle
    Input: typeof Input
    Label: typeof Label
    Progress: typeof Progress
    ScrollArea: typeof ScrollArea
    Select: typeof Select
    SelectContent: typeof SelectContent
    SelectItem: typeof SelectItem
    SelectTrigger: typeof SelectTrigger
    SelectValue: typeof SelectValue
    Separator: typeof Separator
    SettingsActionRow: typeof SettingsActionRow
    SettingsChoiceList: typeof SettingsChoiceList
    SettingsChoiceSheet: typeof SettingsChoiceSheet
    SettingsDetailHeader: typeof SettingsDetailHeader
    SettingsGroup: typeof SettingsGroup
    SettingsNavList: typeof SettingsNavList
    SettingsPage: typeof SettingsPage
    SettingsRow: typeof SettingsRow
    SettingsSectionGroup: typeof SettingsSectionGroup
    SettingsSubpageHeader: typeof SettingsSubpageHeader
    SettingsSwitchRow: typeof SettingsSwitchRow
    SettingsValueRow: typeof SettingsValueRow
    Skeleton: typeof Skeleton
    Spinner: typeof Spinner
    Switch: typeof Switch
    Table: typeof Table
    TableBody: typeof TableBody
    TableCell: typeof TableCell
    TableHead: typeof TableHead
    TableHeader: typeof TableHeader
    TableRow: typeof TableRow
    Tabs: typeof Tabs
    TabsContent: typeof TabsContent
    TabsList: typeof TabsList
    TabsTrigger: typeof TabsTrigger
    Textarea: typeof Textarea
    Popover: typeof Popover
    PopoverAnchor: typeof PopoverAnchor
    PopoverContent: typeof PopoverContent
    PopoverDescription: typeof PopoverDescription
    PopoverHeader: typeof PopoverHeader
    PopoverPanelHeader: typeof PopoverPanelHeader
    PopoverTitle: typeof PopoverTitle
    PopoverTrigger: typeof PopoverTrigger
    Calendar: typeof Calendar
    CalendarDayButton: typeof CalendarDayButton
    ToggleGroup: typeof ToggleGroup
    ToggleGroupItem: typeof ToggleGroupItem
    Tooltip: typeof Tooltip
    TooltipTrigger: typeof TooltipTrigger
    TooltipContent: typeof TooltipContent
    TooltipProvider: typeof TooltipProvider
    ChartContainer: typeof ChartContainer
    ChartTooltip: typeof ChartTooltip
    ChartTooltipContent: typeof ChartTooltipContent
    ChartLegend: typeof ChartLegend
    ChartLegendContent: typeof ChartLegendContent
    Trace: typeof Trace
    TraceCollapsibleTrigger: typeof TraceCollapsibleTrigger
    TraceDescription: typeof TraceDescription
    TraceIcon: typeof TraceIcon
    TraceLine: typeof TraceLine
    TraceTitle: typeof TraceTitle
  }
  /** 宿主那份 recharts（import 'recharts' 会映射到这里，与宿主图表组件同实例） */
  Recharts: typeof Recharts
  icons: typeof PLUGIN_ICONS
  lib: { cn: typeof cn }
  /** 宿主那份 Monaco 编辑器（插件 import `@fizz/agent-kit/features/files/MonacoEditor` 映射到它） */
  MonacoEditor: typeof MonacoEditor
  /** 宿主的拖拽指针管线（插件 import `@fizz/agent-kit/shared/components/ResizeHandle` 映射到它） */
  useDragResize: typeof useDragResize
  /** 宿主的分段切换组件（插件 import `@fizz/agent-kit/shared/components/SegmentedToggle` 映射到它） */
  SegmentedToggle: typeof SegmentedToggle
  /**
   * 往文档里塞一段 CSS（自动去重、按插件打标记）。
   *
   * 为什么由宿主管：插件被卸载 / 换了 bundle 之后，它注入的规则必须能被**精准摘掉**。
   * 让插件自己 `document.head.appendChild` 的话，那些规则会一直留着，
   * 换一个插件（或换了版本）就串味。
   */
  injectStyle: (css: string) => void
}

/** 一次 `render` 的上下文 */
export interface PluginClientRenderContext {
  pluginId: string
  /** manifest 里那句 `client.surfaces[].id` */
  surfaceId: string
  kind: 'view'
  /**
   * 插件自己的多语言（命名空间按 pluginId 隔离）：`language` 跟宿主当前界面语言，
   * `t(key, vars?)` 只查插件前端 bundle 导出的 `messages`（源码 `locales/*.ts`），
   * 缺英文回落中文、再缺返回 key，**不查宿主字典**。
   */
  i18n: PluginClientI18n
  /**
   * @deprecated 旧 API：等价于 `ctx.i18n.t`（只查本插件词典，不再转发宿主 t）。
   * 新代码请统一用 `ctx.i18n.t`。
   */
  t?: (key: string, vars?: Record<string, string | number>) => string
  /** 这一面被打开时的参数（「一个连接一页」这种） */
  params?: Record<string, string | number | boolean>
  /** 当前活动工作区 id（composer 槽位等随会话渲染的插件面用） */
  workspaceId?: string
  /** 当前活动会话 id（composer 槽位随会话渲染，切换会话时更新） */
  conversationId?: string
  /** 宿主确认框（插件面需要二次确认时用；不传则插件自己画） */
  confirm?: (options: {
    title: string
    description?: React.ReactNode
    confirmLabel?: string
    destructive?: boolean
  }) => Promise<boolean>
  /**
   * 请宿主开一个标签页（同一个面 + 不同 `params` = 另一页）。
   *
   * 目标面 `placement: 'sidePanel'` 时开进对话右侧 SidePanel（缺省开进当前宿主所在对话），
   * 否则在主视图区开标签页。标签是宿主的东西（key 分配、拖拽分屏、关闭保护都归它），插件只能请求。
   */
  openView: (req: {
    /** 要打开哪个面（`client.surfaces[].id`） */
    surfaceId: string
    params?: Record<string, string | number | boolean>
    /** 标签上的短名字（缺省「插件」） */
    label?: string
    /** 悬浮标题（缺省同 `label`） */
    title?: string
  }) => void
  /**
   * 调插件服务端半注册的方法；失败会抛错（消息是插件写的那句）。
   * 文件打开器等场景应通过 `options.workspaceId` 显式指定目标工作区，避免分屏下用全局激活工作区串数据。
   */
  rpc: <T = unknown>(method: string, payload?: unknown, options?: { workspaceId?: string }) => Promise<T>
  /**
   * 拉取工作区内某个文件的内容并返回 blob URL（带鉴权 fetch，web / desktop 通用，远端工作区走分片流）。
   *
   * 适合 PPT / PDF 等解析器直接 `fetch(url).arrayBuffer()` 或交给内嵌查看器；
   * `workspaceId` 缺省用当前激活工作区（文件打开器面板请显式传 `ctx.params.workspaceId`）。
   * **调用方负责在不用时 `URL.revokeObjectURL(url)`**，否则整份文件字节会一直留在内存里。
   */
  fetchWorkspaceFileUrl: (path: string, workspaceId?: string) => Promise<string>
  notify: {
    success: (message: string) => void
    error: (message: string) => void
    info: (message: string) => void
    warning: (message: string) => void
  }
  /** 打开插件自己的 WebSocket 端点（`/api/plugins/ws/<pluginId>`） */
  openSocket: (query?: string) => WorkbenchSocket
  /** 订阅服务端半 `ctx.stream.emit(event, data)` 广播的事件；返回退订函数 */
  subscribe: (event: string, handler: (data: unknown) => void) => () => void
  /** 更新当前插件标签页的显示名（没有标签 key 时无效） */
  setTitle: (label: string) => void
  /** 注册关闭 / 刷新守卫：返回 false 取消；传 null 清除 */
  setCloseGuard: (guard: (() => boolean | Promise<boolean>) | null) => void
  /** 弹出宿主文件选择框，返回选中的文件字节（web / desktop / mobile 都可用） */
  pickFiles: () => Promise<Array<{ name: string; size: number; data: Uint8Array }>>
  /** 弹保存框 / 触发下载，把字节写到用户选择的位置；取消返回 null */
  saveFile: (defaultName: string, data: Uint8Array) => Promise<string | null>
  /** 请宿主打开一条会话（自动切到所属工作区并落到对话标签） */
  openConversation: (conversationId: string, workspaceId?: string) => void
  /** 弹出当前插件自身的设置表单（由宿主渲染 `plugin.json` 的 `settings`） */
  openPluginSettings: () => void
}

export interface PluginClientModule {
  render: (surfaceId: string, ctx: PluginClientRenderContext) => React.ReactNode
  /**
   * 插件自己的多语言词典（来自源码 `locales/*.ts`，`client.tsx` 里
   * `export const messages = { zh, en }` 即可）。宿主按 pluginId 绑定到 `ctx.i18n`。
   */
  messages?: PluginMessages
  /**
   * 插件工具的渲染扩展（按**工具名**索引）：工具事件带 `toolPluginId` 时宿主据此
   * 渲染工具卡内容 / 摘要 / 独立分组。见 `plugin-tool-views.ts`。
   */
  tools?: PluginToolViewMap
  /** 插件被卸载 / 换版本时调（清定时器、关连接用） */
  dispose?: () => void
}

type PluginClientFactory = (host: PluginClientHost) => PluginClientModule | void

declare global {
  interface Window {
    /** 插件 bundle 的注册入口（只在加载的那一瞬存在） */
    __FIZZ_PLUGIN__?: (pluginId: string, factory: PluginClientFactory) => void
  }
}

const STYLE_ATTR = 'data-fizz-plugin'

/** 把一段 CSS 挂上文档（同插件只留一段，便于热重载反复调用） */
function injectStyleFor(pluginId: string, css: string): void {
  if (typeof document === 'undefined' || !css) return
  const selector = `style[${STYLE_ATTR}="${CSS.escape(pluginId)}"]`
  const existing = document.querySelector<HTMLStyleElement>(selector)
  if (existing) {
    // 每次 render 都追加的话，改十次就有十份重复规则
    if (existing.textContent !== css) existing.textContent = css
    return
  }
  const style = document.createElement('style')
  style.setAttribute(STYLE_ATTR, pluginId)
  style.textContent = css
  document.head.appendChild(style)
}

/** 摘掉某个插件注入的样式（卸载 / 版本切换时调） */
export function clearPluginStyles(pluginId: string): void {
  if (typeof document === 'undefined') return
  for (const node of document.querySelectorAll(
    `style[${STYLE_ATTR}="${CSS.escape(pluginId)}"]`
  )) {
    node.remove()
  }
}

function buildHost(pluginId: string): PluginClientHost {
  return {
    React,
    ReactDOM,
    h: React.createElement,
    ui: {
      Badge,
      Button,
      Card,
      CardAction,
      CardContent,
      CardDescription,
      CardFooter,
      CardHeader,
      CardTitle,
      Dialog,
      DialogClose,
      DialogContent,
      DialogDescription,
      DialogFooter,
      DialogHeader,
      DialogTitle,
      DatePicker,
      Input,
      Label,
      Progress,
      ScrollArea,
      Select,
      SelectContent,
      SelectItem,
      SelectTrigger,
      SelectValue,
      Separator,
      SettingsActionRow,
      SettingsChoiceList,
      SettingsChoiceSheet,
      SettingsDetailHeader,
      SettingsGroup,
      SettingsNavList,
      SettingsPage,
      SettingsRow,
      SettingsSectionGroup,
      SettingsSubpageHeader,
      SettingsSwitchRow,
      SettingsValueRow,
      Skeleton,
      Spinner,
      Switch,
      Table,
      TableBody,
      TableCell,
      TableHead,
      TableHeader,
      TableRow,
      Tabs,
      TabsContent,
      TabsList,
      TabsTrigger,
      Textarea,
      Popover,
      PopoverAnchor,
      PopoverContent,
      PopoverDescription,
      PopoverHeader,
      PopoverPanelHeader,
      PopoverTitle,
      PopoverTrigger,
      Calendar,
      CalendarDayButton,
      ToggleGroup,
      ToggleGroupItem,
      Tooltip,
      TooltipTrigger,
      TooltipContent,
      TooltipProvider,
      ChartContainer,
      ChartTooltip,
      ChartTooltipContent,
      ChartLegend,
      ChartLegendContent,
      Trace,
      TraceCollapsibleTrigger,
      TraceDescription,
      TraceIcon,
      TraceLine,
      TraceTitle
    },
    Recharts,
    icons: PLUGIN_ICONS,
    lib: { cn },
    MonacoEditor,
    useDragResize,
    SegmentedToggle,
    injectStyle: (css) => injectStyleFor(pluginId, css)
  }
}

/**
 * 执行一段 bundle 源码，取出它注册的模块。
 *
 * 注册是**同步**的：`new Function(code)()` 这一行里插件必须调完 `__FIZZ_PLUGIN__`。
 * 这样宿主不需要「等一个可能永远不来的回调」，也不会出现「脚本报错但界面一直转圈」。
 */
function evaluateBundle(pluginId: string, code: string): PluginClientModule {
  const previous = window.__FIZZ_PLUGIN__
  const host = buildHost(pluginId)
  let factory: PluginClientFactory | undefined
  window.__FIZZ_PLUGIN__ = (id, incoming) => {
    // 只认自己那一条：bundle 里写错 id 是最常见的低级错误，直接报出来
    if (id === pluginId) factory = incoming
  }
  try {
    // `__FIZZ_HOST__` 参数给构建产物里的宿主模块 shim 用（`react` / `@fizz/ui/*` 等）；
    // 见 `scripts/build-plugin-client.mjs`。
    // eslint-disable-next-line no-new-func -- 见文件头「为什么是 new Function」
    new Function('__FIZZ_HOST__', code)(host)
  } finally {
    window.__FIZZ_PLUGIN__ = previous
  }
  if (!factory) {
    throw new Error(
      `插件「${pluginId}」的前端 bundle 没有调用 window.__FIZZ_PLUGIN__('${pluginId}', factory)` +
        '（注册必须在顶层同步执行；动态 import 里注册的那种，宿主等不到）'
    )
  }
  const mod = factory(host)
  if (!mod || typeof mod.render !== 'function') {
    throw new Error(`插件「${pluginId}」的前端 bundle 没有返回 { render(surfaceId, ctx) }`)
  }
  return mod
}

/** 已加载的 bundle：`pluginId` → 版本号 + 模块（版本变了就换） */
const loaded = new Map<string, { rev: string; module: PluginClientModule }>()
/** 正在加载的（同一个面并发渲染时只跑一次） */
const inflight = new Map<string, Promise<PluginClientModule>>()

/**
 * 加载（或复用）一个插件的前端 bundle。
 *
 * `rev` 来自界面清单（服务端按 bundle 的 mtime+size 算）。变了就重新拉、重新执行，
 * 并把旧模块的 `dispose` 与它注入的样式一并清掉 —— 作者改 `client.js` 之后用户刷一下
 * 就能看到，不必重启（服务端半本来就是每轮热加载的，前端半不热更会非常割裂）。
 */
export async function loadPluginClient(opts: {
  pluginId: string
  rev: string
  /** 取源码（走 `app.api.loadPluginClient`） */
  fetchCode: () => Promise<{ code: string; rev: string }>
}): Promise<PluginClientModule> {
  const { pluginId, rev } = opts
  const cached = loaded.get(pluginId)
  if (cached && cached.rev === rev) return cached.module

  const running = inflight.get(pluginId)
  if (running) return await running

  const task = (async () => {
    const { code } = await opts.fetchCode()
    const previous = loaded.get(pluginId)
    if (previous) {
      // 换版本之前先收拾旧世界：定时器、连接、注入的 CSS
      try {
        previous.module.dispose?.()
      } catch {
        /* 插件的 dispose 自己炸了不该连累新版本加载 */
      }
      clearPluginStyles(pluginId)
    }
    const module = evaluateBundle(pluginId, code)
    loaded.set(pluginId, { rev, module })
    // 工具渲染扩展：模块换版本 / 消失时同步换掉注册表里的那一份
    if (module.tools && Object.keys(module.tools).length) {
      registerPluginToolViews(pluginId, module.tools, module.messages)
    } else {
      unregisterPluginToolViews(pluginId)
    }
    return module
  })()

  inflight.set(pluginId, task)
  try {
    return await task
  } finally {
    inflight.delete(pluginId)
  }
}

/** 卸载一个插件的前端半（插件被删 / 停用时调） */
export function unloadPluginClient(pluginId: string): void {
  const entry = loaded.get(pluginId)
  if (entry) {
    try {
      entry.module.dispose?.()
    } catch {
      /* 卸载阶段的异常不往外抛 */
    }
    loaded.delete(pluginId)
  }
  clearPluginStyles(pluginId)
  unregisterPluginToolViews(pluginId)
}

/**
 * 只保留 `keep` 里这些插件的模块，其余就地卸载。
 *
 * 由界面清单的 store 在每次刷新后调用：插件被停用 / 删掉 / 改回纯服务端之后，
 * 它注册的定时器、事件监听、注入的 CSS 必须立刻释放 —— 否则用户「卸了插件还看到
 * 它在后台每分钟请求一次」，只能靠重启应用解决。
 */
export function retainPluginClients(keep: Set<string>): void {
  for (const pluginId of [...loaded.keys()]) {
    if (!keep.has(pluginId)) unloadPluginClient(pluginId)
  }
}

/** 当前已加载的插件 id（排障 / 测试用） */
export function loadedPluginClients(): string[] {
  return [...loaded.keys()].sort()
}

/** 已加载模块的只读查询（工具渲染扩展按需取词典等） */
export function getLoadedPluginClient(pluginId: string): PluginClientModule | undefined {
  return loaded.get(pluginId)?.module
}

/** 已加载模块的版本指纹（没加载 / 已被卸载时为 undefined） */
export function getLoadedPluginClientRev(pluginId: string): string | undefined {
  return loaded.get(pluginId)?.rev
}
