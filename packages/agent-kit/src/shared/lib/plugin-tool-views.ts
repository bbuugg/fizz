/**
 * 插件**工具渲染扩展**的注册表（纯模块：不 import 任何 React 运行时 / UI 组件）。
 *
 * 插件前端 bundle 除了 `render(surfaceId, ctx)`，还可以导出 `tools`：
 *
 * ```ts
 * export const tools = {
 *   todowrite: {
 *     standalone: true, // 独立展示，不进过程分组（如计划快照）
 *     title: (ctx) => ctx.i18n.t('执行计划'),
 *     summary: (ctx) => ..., // 工具卡头部 / 过程分组抬头的一行明细
 *     render: (ctx) => React.createElement(MyCard, ctx) // 工具卡的展开内容
 *   }
 * }
 * ```
 *
 * 宿主侧只认「工具事件上带的 `toolPluginId`」去查这张表；插件停用 / 未加载 / 旧历史没有
 * `toolPluginId` 时查不到，界面自然落回通用工具卡 —— **宿主不认识任何插件工具名**。
 *
 * 为什么不和 `plugin-client.ts` 放一起：`parts.ts` / `tool-display-adapters.ts` 这些
 * 纯逻辑模块要同步读摘要与标题，不能因此把 React / recharts / 编辑器组件拖进模块图。
 */
import type { ReactNode } from 'react'
import { getLanguage } from '@fizz/i18n'
import { createPluginTranslator, type PluginClientI18n, type PluginMessages } from './plugin-i18n'

export interface PluginToolViewContext {
  pluginId: string
  toolName: string
  input: unknown
  output: unknown
  isError: boolean
  /** 本轮直播里仍在跑（历史里残留的未结算 part 为 false） */
  live: boolean
  turnDone: boolean
  i18n: PluginClientI18n
}

export interface PluginToolView {
  /** 独立展示（不进过程分组），例如计划快照 */
  standalone?: boolean
  /** 没有步骤标题（`part.label`）时的工具卡标题兜底 */
  title?: (ctx: PluginToolViewContext) => string | undefined
  /** 一行明细：工具卡头部与过程分组抬头都用它 */
  summary?: (ctx: PluginToolViewContext) => string | undefined
  /** 工具卡的展开内容（宿主仍在外面包统一折叠外壳）；返回空则落回通用卡片 */
  render?: (ctx: PluginToolViewContext) => ReactNode
}

export type PluginToolViewMap = Record<string, PluginToolView>

interface RegisteredViews {
  views: PluginToolViewMap
  messages?: PluginMessages
}

const registry = new Map<string, RegisteredViews>()
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribePluginToolViews(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getPluginToolViewsVersion(): number {
  return version
}

export function registerPluginToolViews(
  pluginId: string,
  views: PluginToolViewMap,
  messages?: PluginMessages
): void {
  const normalized: PluginToolViewMap = {}
  for (const [name, view] of Object.entries(views ?? {})) {
    if (!name.trim() || !view || typeof view !== 'object') continue
    normalized[name] = view
  }
  if (Object.keys(normalized).length === 0) {
    unregisterPluginToolViews(pluginId)
    return
  }
  registry.set(pluginId, { views: normalized, ...(messages ? { messages } : {}) })
  version += 1
  emit()
}

export function unregisterPluginToolViews(pluginId: string): void {
  if (!registry.delete(pluginId)) return
  version += 1
  emit()
}

export function pluginToolViewOf(pluginId: string, toolName: string): PluginToolView | undefined {
  return registry.get(pluginId)?.views[toolName]
}

export function pluginToolMessagesOf(pluginId: string): PluginMessages | undefined {
  return registry.get(pluginId)?.messages
}

/** 插件工具界面的多语言上下文（按插件自己的词典；语言取宿主当前值） */
export function createPluginToolI18n(
  messages: PluginMessages | undefined,
  language: PluginClientI18n['language']
): PluginClientI18n {
  return { language, t: createPluginTranslator(messages, language) }
}

export interface PluginToolPartLike {
  toolPluginId?: string
  toolName: string
  input?: unknown
  output?: unknown
  isError?: boolean
}

export function createPluginToolViewContext(
  part: PluginToolPartLike,
  extras?: { live?: boolean; turnDone?: boolean; language?: PluginClientI18n['language'] }
): PluginToolViewContext & { pluginId: string } {
  const pluginId = part.toolPluginId ?? ''
  const language = extras?.language ?? getLanguage()
  return {
    pluginId,
    toolName: part.toolName,
    input: part.input,
    output: part.output,
    isError: part.isError === true,
    live: extras?.live === true,
    turnDone: extras?.turnDone === true,
    i18n: createPluginToolI18n(pluginToolMessagesOf(pluginId), language)
  }
}

/** 纯逻辑路径（头部 / 过程分组 / 预览）取插件工具摘要 */
export function pluginToolSummaryOf(part: PluginToolPartLike): string | undefined {
  const pluginId = part.toolPluginId
  if (!pluginId || !part.toolName) return undefined
  const view = pluginToolViewOf(pluginId, part.toolName)
  if (!view?.summary) return undefined
  const summary = view.summary(createPluginToolViewContext(part))
  return typeof summary === 'string' && summary.trim() ? summary.trim() : undefined
}

/** 纯逻辑路径取插件提供的标题兜底（有步骤标题 `part.label` 时调用方不要用它） */
export function pluginToolTitleOf(part: PluginToolPartLike): string | undefined {
  const pluginId = part.toolPluginId
  if (!pluginId || !part.toolName) return undefined
  const view = pluginToolViewOf(pluginId, part.toolName)
  if (!view?.title) return undefined
  const title = view.title(createPluginToolViewContext(part))
  return typeof title === 'string' && title.trim() ? title.trim() : undefined
}

/** 该工具是否声明为独立展示（不进过程分组） */
export function isStandalonePluginTool(part: PluginToolPartLike): boolean {
  const pluginId = part.toolPluginId
  if (!pluginId || !part.toolName) return false
  return pluginToolViewOf(pluginId, part.toolName)?.standalone === true
}
