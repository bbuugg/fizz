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
 * 构建脚本会自动生成这层外壳，并把 `react` / `react/jsx-runtime` / `@fizz/ui*` /
 * `lucide-react` 等 import 映射到宿主模块表（见 `scripts/build-plugin-client.mjs`）。author 按普通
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
import * as ReactJsxRuntime from 'react/jsx-runtime'
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime'
import * as Recharts from 'recharts'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { PluginClientI18n, PluginMessages } from '@fizz/agent-kit/shared/lib/plugin-i18n'
export type { PluginClientI18n } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import {
  registerPluginToolViews,
  unregisterPluginToolViews,
  type PluginToolViewMap
} from '@fizz/agent-kit/shared/lib/plugin-tool-views'
import MonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import { triggerBlobDownload } from '@fizz/agent-client/download-file'
import { openExternal } from '@fizz/agent-client/web-host'
import type { WorkbenchSocket } from '@fizz/agent-client/host'

/** 宿主 UI 命名空间：直接是 `@fizz/ui` 根入口的全部导出（新组件无需改任何清单） */
type HostUi = typeof import('@fizz/ui')
/** 宿主图标命名空间：`lucide-react` 的全部导出（任意图标都可以直接 import，无需白名单） */
type HostIcons = typeof import('lucide-react')

/**
 * 懒加载整个 `@fizz/ui` / `lucide-react`（异步 chunk）：不把主界面没用到的基础组件与
 * 图标塞进首屏包，同时保证插件用到任意组件 / 图标时都有对应代码与 CSS。
 */
let hostUiPromise: Promise<HostUi> | undefined
function loadHostUi(): Promise<HostUi> {
  hostUiPromise ??= import('@fizz/ui')
  return hostUiPromise
}
let hostIconsPromise: Promise<HostIcons> | undefined
function loadHostIcons(): Promise<HostIcons> {
  hostIconsPromise ??= import('lucide-react')
  return hostIconsPromise
}

/** 传给插件 bundle 的模块表（**唯一**依赖来源，插件不该自带这些） */
export interface PluginClientHost {
  /** 宿主那份 React（含全部 hooks） */
  React: typeof React
  /** 宿主那份 ReactDOM（`createPortal` / `flushSync` 等；`react-dom` import 会映射到这里） */
  ReactDOM: typeof ReactDOM
  /** `React.createElement` 的别名，写起来短一点 */
  h: typeof React.createElement
  /**
   * 宿主那份 JSX runtime。插件 bundle 按生产模式编译，JSX 会转成 `jsx` / `jsxs`；
   * 必须直接用它做元素（保留宿主开发态对静态 children 数组的校验）
   */
  jsxRuntime: {
    Fragment: typeof ReactJsxRuntime.Fragment
    jsx: typeof ReactJsxRuntime.jsx
    jsxs: typeof ReactJsxRuntime.jsxs
    jsxDEV: typeof ReactJsxDevRuntime.jsxDEV
  }
  /**
   * `@fizz/ui` 根入口的完整命名空间。插件构建产物把 `@fizz/ui` 及子路径整体当成
   * 外部模块，从这里按属性取组件，所以不需要任何逐组件映射表。
   */
  ui: HostUi
  /** 宿主那份 recharts（import 'recharts' 会映射到这里，与宿主图表组件同实例） */
  Recharts: typeof Recharts
  /**
   * `lucide-react` 的完整命名空间。插件构建产物把 `lucide-react` 整体当成外部模块，
   * 从这里按属性取图标，所以任意图标都不需要单独打包或维护白名单。
   */
  icons: HostIcons
  lib: { cn: typeof cn; openExternal: typeof openExternal; triggerBlobDownload: typeof triggerBlobDownload }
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

/** 自定义 settings 面读取 / 保存插件设置项时用的视图形状（与宿主 `PluginSettingView` 对齐） */
export interface PluginSettingsBridgeItem {
  id: string
  title: string
  description?: string
  type: string
  secret?: boolean
  value?: unknown
  hasValue?: boolean
  placeholder?: string
  options?: Array<{ label: string; value: string }>
  min?: number
  max?: number
  step?: number
  default?: unknown
  multiline?: boolean
  integer?: boolean
  section?: string
  pathKind?: 'file' | 'directory'
  action?: string
  actionLabel?: string
  dependsOn?: { id: string; equals?: unknown }
}

/**
 * 插件设置读写桥：只对 `placement: 'settings'` 的自定义设置面开放。
 * `load` 返回宿主已合并当前值的设置视图（密钥项只有 `hasValue`，明文不出网）；
 * `save` 走与设置页相同的 `POST /api/plugins/config` 校验 / 加密链路；
 * `Field` 直接渲染某个声明字段的原生设置行（控件交互、密钥占位、dependsOn 与自动表单一致），
 * 适合自定义布局里只手写少量特殊控件、普通字段交给宿主的场景。
 */
export interface PluginSettingsBridge {
  load: () => Promise<PluginSettingsBridgeItem[]>
  save: (patch: Record<string, unknown>) => Promise<void>
  /** 单个设置项的原生渲染原语（组件引用稳定，可直接写 `<ctx.pluginSettings.Field id="..." />`） */
  Field: React.ComponentType<{ id: string }>
}

/** 插件登记到宿主「面板操作」菜单的菜单项（与标签条右端菜单同一套交互与样式）。 */
export interface PluginPanelActionItem {
  id: string
  label: string
  icon?: React.ReactNode
  /** 右侧状态（勾选 / 数量徽标…） */
  trailing?: React.ReactNode
  hint?: string
  danger?: boolean
  disabled?: boolean
  /** 子菜单：点进去 / 右方向键展开，返回键或左方向键回到上一级 */
  children?: PluginPanelActionItem[]
  onSelect?: () => void
}

/** 一次 `render` 的上下文 */
export interface PluginClientRenderContext {
  /** 仅独立桌面挂件提供。坐标/尺寸使用 DIP；命中测试为窗口内 CSS 像素。 */
  widget?: {
    readonly instanceId: string
    close(): void
    setSize(width: number, height: number): void
    setPosition(x: number, y: number): void
    setAlwaysOnTop(pinned: boolean): void
    setClickThrough(pass: 'auto' | 'always' | 'never'): void
    getBounds(): Promise<{ x: number; y: number; width: number; height: number }>
    getDisplays(): Promise<{ x: number; y: number; width: number; height: number }[]>
    setHitTest(test: (x: number, y: number) => boolean): () => void
  }
  /** 工作台悬浮层和独立桌面挂件可见的聚合状态，不含会话标识、消息或工具参数。 */
  agentStatus?: 'idle' | 'working' | 'approval'
  /** 仅 overlay 面提供；id 在面内唯一。初始位置为相对可用区域左上角的 CSS 像素。 */
  OverlayWidget?: React.ComponentType<{
    id: string
    initial?: { x: number; y: number }
    /** 装饰类挂件可将手柄叠在左上角；鼠标悬停、键盘聚焦或触屏时显示。 */
    autoHideHandle?: boolean
    /** 插件自行提供拖动和键盘操作时可完全移除手柄。 */
    hideHandle?: boolean
    controllerRef?: React.Ref<{
      bounds(): { x: number; y: number; maxX: number; maxY: number; left: number; top: number }
      moveTo(x: number, y: number, remember?: boolean): void
    }>
    children: React.ReactNode
  }>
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
    /** 显示持续等待提示；调用方必须在完成、取消或卸载时 dismiss 返回的 id。 */
    loading: (message: string) => string | number
    /** 仅关闭指定提示，避免干扰宿主或其他插件的通知。 */
    dismiss: (id: string | number) => void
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
  /** 更新当前插件标签页的图标（传 null 恢复面 / 插件默认图标；没有标签 key 时无效） */
  setTabIcon: (icon: React.ReactNode | null) => void
  /**
   * 登记当前插件标签页的「面板操作」菜单项（与宿主自带的刷新 / 设置合并显示）；
   * 传空数组或 null 清除，插件面卸载时宿主自动清除；没有标签 key 的面无效。
   */
  setPanelActions: (items: PluginPanelActionItem[] | null) => void
  /** 注册关闭 / 刷新守卫：返回 false 取消；传 null 清除 */
  setCloseGuard: (guard: (() => boolean | Promise<boolean>) | null) => void
  /** 弹出宿主文件选择框，返回选中的文件字节（web / desktop / mobile 都可用） */
  pickFiles: () => Promise<Array<{ name: string; size: number; data: Uint8Array }>>
  /** 弹保存框 / 触发下载，把字节写到用户选择的位置；取消返回 null */
  saveFile: (defaultName: string, data: Uint8Array) => Promise<string | null>
  /** 请宿主打开一条会话（自动切到所属工作区并落到对话标签） */
  openConversation: (conversationId: string, workspaceId?: string) => void
  /** 打开当前插件的设置：有自定义设置面时进入详情页，否则弹出静态表单。 */
  openPluginSettings: () => void
  /** 设置面和状态栏面可读写本插件设置；Field 只在设置面渲染。 */
  pluginSettings?: PluginSettingsBridge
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

type PluginClientFactory = (host: PluginClientHost) => PluginClientModule | void | Promise<PluginClientModule | void>

declare global {
  interface Window {
    /** 插件 bundle 的注册入口（只在加载的那一瞬存在） */
    __FIZZ_PLUGIN__?: (pluginId: string, factory: PluginClientFactory) => void
  }
}

import { createPluginChunkLoader } from './plugin-chunks'
import type { PluginClientBundle } from '@fizz/contracts/agent-api'
import { ClientModules } from './client-modules'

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

function buildHost(pluginId: string, ui: HostUi, icons: HostIcons): PluginClientHost {
  return {
    React,
    ReactDOM,
    h: React.createElement,
    jsxRuntime: {
      Fragment: ReactJsxRuntime.Fragment,
      jsx: ReactJsxRuntime.jsx,
      jsxs: ReactJsxRuntime.jsxs,
      // 生产版 react-jsx-dev-runtime 的 jsxDEV 是 undefined，回落到 jsx
      jsxDEV: ReactJsxDevRuntime.jsxDEV ?? ReactJsxRuntime.jsx
    },
    ui,
    Recharts,
    icons,
    lib: { cn, openExternal, triggerBlobDownload },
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
async function evaluateBundle(pluginId: string, code: string, host: PluginClientHost): Promise<PluginClientModule> {
  const previous = window.__FIZZ_PLUGIN__
  let factory: PluginClientFactory | undefined
  window.__FIZZ_PLUGIN__ = (id, incoming) => {
    // 只认自己那一条：bundle 里写错 id 是最常见的低级错误，直接报出来
    if (id === pluginId) factory = incoming
  }
  try {
    // `__FIZZ_HOST__` 参数给构建产物里的宿主模块 shim 用（`react` / `cn` 等），
    // `@fizz/ui` / `lucide-react` 走外层注入的 `__FIZZ_HOST_UI__` / `__FIZZ_HOST_ICONS__`；
    // 见 `@fizz/plugin-sdk/vite`。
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
  const mod = await factory(host)
  if (!mod || typeof mod.render !== 'function') {
    throw new Error(`插件「${pluginId}」的前端 bundle 没有返回 { render(surfaceId, ctx) }`)
  }
  return mod
}

/** 已加载的 bundle：`pluginId` → 版本号 + 模块（版本变了就换） */
const styles = new WeakMap<PluginClientModule, string>()
const clients = new ClientModules<PluginClientModule>(module => {
  try { module.dispose?.() } catch { /* 回收失败不能阻塞切换 */ }
}, (id, module) => {
  clearPluginStyles(id)
  if (module) injectStyleFor(id, styles.get(module) ?? '')
  if (module?.tools && Object.keys(module.tools).length) {
    registerPluginToolViews(id, module.tools, module.messages)
  } else unregisterPluginToolViews(id)
})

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
  fetchCode: () => Promise<PluginClientBundle>
  fetchChunk?: (file: string, rev: string) => Promise<Pick<PluginClientBundle, 'code' | 'rev'>>
}): Promise<PluginClientModule> {
  const { pluginId, rev } = opts
  return clients.load(pluginId, rev, async current => {
    const [bundle, ui, icons] = await Promise.all([opts.fetchCode(), loadHostUi(), loadHostIcons()])
    if (!current() || bundle.rev !== rev) throw new Error('插件版本已变更，请刷新插件列表')
    const host: PluginClientHost & { loadModule?: (file: string) => Promise<unknown> } = buildHost(pluginId, ui, icons)
    let css = ''
    let module: PluginClientModule | undefined
    if (bundle.chunks) {
      const fetchChunk = opts.fetchChunk
      if (!fetchChunk) throw new Error('宿主未提供插件分包加载通道')
      host.loadModule = createPluginChunkLoader({
        manifest: bundle.chunks, rev, host, fetchChunk,
        active: () => current() || (module !== undefined && clients.get(pluginId)?.module === module)
      })
    }
    host.injectStyle = value => {
      if (!module) css = value
      else if (clients.get(pluginId)?.module === module) injectStyleFor(pluginId, value)
    }
    module = await evaluateBundle(pluginId, bundle.code, host)
    styles.set(module, css)
    return module
  })
}

/** 卸载一个插件的前端半（插件被删 / 停用时调） */
export function unloadPluginClient(pluginId: string): void {
  clients.unload(pluginId)
}

/**
 * 只保留 `keep` 里这些插件的模块，其余就地卸载。
 *
 * 由界面清单的 store 在每次刷新后调用：插件被停用 / 删掉 / 改回纯服务端之后，
 * 它注册的定时器、事件监听、注入的 CSS 必须立刻释放 —— 否则用户「卸了插件还看到
 * 它在后台每分钟请求一次」，只能靠重启应用解决。
 */
export function retainPluginClients(keep: Set<string>): void {
  clients.retain(keep)
}

/** 当前已加载的插件 id（排障 / 测试用） */
export function loadedPluginClients(): string[] {
  return clients.ids()
}

/** 已加载模块的只读查询（工具渲染扩展按需取词典等） */
export function getLoadedPluginClient(pluginId: string): PluginClientModule | undefined {
  return clients.get(pluginId)?.module
}

/** 已加载模块的版本指纹（没加载 / 已被卸载时为 undefined） */
export function getLoadedPluginClientRev(pluginId: string): string | undefined {
  return clients.get(pluginId)?.rev
}
