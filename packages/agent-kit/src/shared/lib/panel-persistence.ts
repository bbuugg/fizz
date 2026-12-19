/**
 * 主区域多标签面板的**持久化快照**：纯格式 + 校验修正（不碰 React、不直接改运行态）。
 *
 * 快照保存两件事：
 * - 面板布局（`PanelState`：分屏树 + 各组标签 + 焦点组，`PaneSplit.sizes` 就是分隔条比例）；
 * - 每颗标签的身份指向：对话标签指向哪条会话 / 哪份草稿，工具标签的登记元数据。
 *
 * 运行期恢复由 `features/panel-contributions/panel-session-persistence.ts` 编排：它把这里
 * 解析出来的数据写回 `panel-store` / `tool-tabs` / `conversation-tabs`，并订阅变化写盘。
 *
 * ## 校验为什么这么严
 *
 * localStorage 是外部数据：可能被旧版本 / 手改 / 半截写入弄坏。坏数据如果原样塞回状态机，
 * 轻则标签消失，重则布局树出现重复组 id、孤儿组或空叶子，把用户正在看的那一格弄丢。
 * 所以解析时一律按「能确认合法才留下」的口径：
 * - 不认识的版本 / 不是 JSON → 当作没有快照；
 * - 单条标签元数据坏掉 → 只丢这一条，其 key 在布局里也被摘掉；
 * - 布局树坏掉但标签元数据还能读 → 退回单组布局，至少把标签按序救回来；
 * - 全部失效 → 返回 `null`，走原本的冷启动流程（补一颗新对话标签）。
 */
import {
  alignToTabs,
  initialState,
  type PanelGroup,
  type PanelState
} from '@fizz/agent-kit/shared/lib/panel-groups'
import {
  collectGroupIds,
  firstGroupId,
  genPaneId,
  verifyLayout,
  type PaneNode
} from '@fizz/agent-kit/shared/lib/pane-layout'
import {
  isConversationTabKey,
  isFilesTabKey,
  isHostTabKey,
  isLocalTabKey,
  isLogsTabKey,
  isPluginTabKey,
  isScriptsTabKey,
  isSettingsTabKey,
  isSftpTabKey,
  isTriggersTabKey,
  isTunnelTabKey
} from '@fizz/agent-kit/shared/lib/panel-tabs'
import type { ToolTab, ToolTabKind } from '@fizz/agent-kit/shared/lib/tool-tabs'

export const PANEL_SESSION_STORAGE_KEY = 'fizz.panel.session.v1'
const PANEL_SESSION_VERSION = 1

export interface PersistedConversationTab {
  kind: 'conversation'
  key: string
  /** 指向的会话；`null` = 新对话草稿 */
  conversationId: string | null
  /** 草稿的跨刷新存档作用域（`draft:<uuid>`），只有草稿标签有 */
  storageScope?: string
}

export interface PersistedToolTab {
  kind: 'tool'
  key: string
  tool: ToolTab
}

export type PersistedPanelTab = PersistedConversationTab | PersistedToolTab

export interface PersistedPanelSnapshot {
  version: number
  state: PanelState
  tabs: PersistedPanelTab[]
}

const TOOL_KIND_CHECKS: Record<ToolTabKind, (key: string) => boolean> = {
  host: isHostTabKey,
  local: isLocalTabKey,
  scripts: isScriptsTabKey,
  plugin: isPluginTabKey,
  sftp: isSftpTabKey,
  tunnel: isTunnelTabKey,
  logs: isLogsTabKey,
  triggers: isTriggersTabKey,
  files: isFilesTabKey,
  settings: isSettingsTabKey
}

const DEFAULT_TOOL_LABEL: Record<ToolTabKind, string> = {
  host: '主机',
  local: '终端',
  scripts: '脚本',
  plugin: '插件',
  sftp: '文件',
  tunnel: '隧道',
  logs: '日志',
  triggers: '定时任务',
  files: '文件管理',
  settings: '设置'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function isUnsafeKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype'
}

function stringField(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key]
  return typeof value === 'string' ? value : undefined
}

function paramsField(raw: unknown): Record<string, string | number | boolean> | undefined {
  if (!isRecord(raw)) return undefined
  const out: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (isUnsafeKey(key)) continue
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * 把一条工具标签元数据收敛成可持久化 / 可恢复的形状。
 *
 * 一次性指令与运行期状态不落盘：`scriptInput`（恢复不能重放脚本）、`tunnelHostId` /
 * `settingsTab` 的请求序号（恢复不能弹新建弹窗 / 强制切页）、`resume`（是否已接回由连接
 * 那一刻决定）。
 */
function sanitizeTool(raw: unknown, key: string): ToolTab | null {
  if (!isRecord(raw)) return null
  const kind = raw.kind
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(TOOL_KIND_CHECKS, kind)) {
    return null
  }
  const toolKind = kind as ToolTabKind
  if (!TOOL_KIND_CHECKS[toolKind](key)) return null

  const label =
    typeof raw.label === 'string' && raw.label.trim() ? raw.label : DEFAULT_TOOL_LABEL[toolKind]
  const tool: ToolTab = {
    key,
    kind: toolKind,
    label,
    title: typeof raw.title === 'string' ? raw.title : label
  }

  const alias = typeof raw.alias === 'string' ? raw.alias.trim() : ''
  if (alias) tool.alias = alias
  const cwd = stringField(raw, 'cwd')
  if (cwd !== undefined) tool.cwd = cwd
  if (raw.shellId === null || typeof raw.shellId === 'string') {
    tool.shellId = raw.shellId as string | null
  }
  const shellName = stringField(raw, 'shellName')
  if (shellName !== undefined) tool.shellName = shellName
  if (Array.isArray(raw.args)) {
    const args = raw.args.filter((item): item is string => typeof item === 'string')
    if (args.length > 0) tool.args = args
  }
  const autoCommand = stringField(raw, 'autoCommand')
  if (autoCommand) tool.autoCommand = autoCommand
  const sshHostId = stringField(raw, 'sshHostId')
  if (sshHostId) tool.sshHostId = sshHostId
  const sshTerminalId = stringField(raw, 'sshTerminalId')
  if (sshTerminalId) tool.sshTerminalId = sshTerminalId
  const localHostId = stringField(raw, 'localHostId')
  const localTerminalId = stringField(raw, 'localTerminalId')
  if (localHostId && localTerminalId) {
    tool.localHostId = localHostId
    tool.localTerminalId = localTerminalId
  }
  const sftpHostId = stringField(raw, 'sftpHostId')
  if (sftpHostId) tool.sftpHostId = sftpHostId
  const pluginId = stringField(raw, 'pluginId')
  const surfaceId = stringField(raw, 'surfaceId')
  if (pluginId && surfaceId) {
    tool.pluginId = pluginId
    tool.surfaceId = surfaceId
    const params = paramsField(raw.params)
    if (params) tool.params = params
  }
  const settingsTab = stringField(raw, 'settingsTab')
  if (settingsTab) tool.settingsTab = settingsTab

  if (toolKind === 'host' && !tool.sshHostId) return null
  if (toolKind === 'sftp' && !tool.sftpHostId) return null
  if (toolKind === 'plugin' && (!tool.pluginId || !tool.surfaceId)) return null
  return tool
}

/** 写盘前清理一条工具标签元数据（丢掉一次性 / 运行期字段）；不合格返回 `null` */
export function sanitizeToolTabForStorage(tool: ToolTab): ToolTab | null {
  return sanitizeTool(tool, tool.key)
}

function sanitizeTabEntry(raw: unknown): PersistedPanelTab | null {
  if (!isRecord(raw) || typeof raw.key !== 'string' || !raw.key) return null
  const key = raw.key
  if (raw.kind === 'conversation') {
    if (!isConversationTabKey(key)) return null
    const conversationId = raw.conversationId
    if (conversationId !== null && (typeof conversationId !== 'string' || !conversationId)) {
      return null
    }
    const entry: PersistedConversationTab = {
      kind: 'conversation',
      key,
      conversationId
    }
    const storageScope = stringField(raw, 'storageScope')
    if (storageScope) entry.storageScope = storageScope
    return entry
  }
  if (raw.kind === 'tool') {
    const tool = sanitizeTool(raw.tool, key)
    if (!tool) return null
    return { kind: 'tool', key, tool }
  }
  return null
}

function sanitizeNode(
  node: unknown,
  groups: Record<string, PanelGroup>,
  seen: Set<string>
): PaneNode | null {
  if (!isRecord(node)) return null
  if (node.type === 'leaf') {
    const groupId = node.groupId
    if (typeof groupId !== 'string' || !hasOwn(groups, groupId)) return null
    const group = groups[groupId]
    if (!group || group.tabIds.length === 0 || seen.has(groupId)) return null
    seen.add(groupId)
    return {
      id: typeof node.id === 'string' && node.id ? node.id : genPaneId(),
      type: 'leaf',
      groupId
    }
  }
  if (node.type === 'split') {
    if (node.direction !== 'row' && node.direction !== 'col') return null
    if (!Array.isArray(node.children)) return null
    const rawSizes = Array.isArray(node.sizes) ? node.sizes : []
    const pairs: { node: PaneNode; size: number }[] = []
    node.children.forEach((rawChild, index) => {
      const child = sanitizeNode(rawChild, groups, seen)
      if (!child) return
      const rawSize = rawSizes[index]
      const size = typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 1
      pairs.push({ node: child, size })
    })
    if (pairs.length === 0) return null
    if (pairs.length === 1) return pairs[0].node
    const total = pairs.reduce((sum, pair) => sum + pair.size, 0)
    return {
      id: typeof node.id === 'string' && node.id ? node.id : genPaneId(),
      type: 'split',
      direction: node.direction,
      sizes: pairs.map((pair) => pair.size / total),
      children: pairs.map((pair) => pair.node)
    }
  }
  return null
}

function sanitizeState(rawState: unknown, entryKeys: string[]): PanelState | null {
  if (entryKeys.length === 0) return null
  const validKeys = new Set(entryKeys)
  const rawRecord = isRecord(rawState) ? rawState : null

  let layout: PaneNode | null = null
  let groups: Record<string, PanelGroup> = {}
  if (rawRecord && isRecord(rawRecord.groups) && isRecord(rawRecord.layout)) {
    const candidates: Record<string, PanelGroup> = {}
    for (const [groupId, rawGroup] of Object.entries(rawRecord.groups)) {
      if (!isRecord(rawGroup) || typeof groupId !== 'string' || isUnsafeKey(groupId)) continue
      const rawTabIds = rawGroup.tabIds
      if (!Array.isArray(rawTabIds)) continue
      const tabIds: string[] = []
      for (const item of rawTabIds) {
        if (typeof item === 'string' && validKeys.has(item) && !tabIds.includes(item)) {
          tabIds.push(item)
        }
      }
      const activeTabId =
        typeof rawGroup.activeTabId === 'string' && tabIds.includes(rawGroup.activeTabId)
          ? rawGroup.activeTabId
          : (tabIds[0] ?? null)
      candidates[groupId] = { id: groupId, tabIds, activeTabId }
    }
    const seen = new Set<string>()
    const parsed = sanitizeNode(rawRecord.layout, candidates, seen)
    if (parsed) {
      const nextGroups: Record<string, PanelGroup> = {}
      for (const groupId of collectGroupIds(parsed)) {
        const candidate = candidates[groupId]
        if (candidate) nextGroups[groupId] = candidate
      }
      layout = parsed
      groups = nextGroups
    }
  }

  const allKeys = entryKeys.filter((key) => validKeys.has(key))
  if (!layout) return initialState(allKeys)

  const rawActiveGroupId =
    rawRecord &&
    typeof rawRecord.activeGroupId === 'string' &&
    hasOwn(groups, rawRecord.activeGroupId)
      ? rawRecord.activeGroupId
      : (firstGroupId(layout) ?? '')
  const state: PanelState = { layout, groups, activeGroupId: rawActiveGroupId }
  // 布局里没被任何组认领的合法标签补回焦点组；被丢掉的无效标签不在这里（组里已过滤）
  const aligned = alignToTabs(state, allKeys)
  if (verifyLayout(collectGroupIds(aligned.layout), aligned.layout) !== null) {
    return initialState(allKeys)
  }
  return aligned
}

/** 把当前运行态快照成可落盘格式（只保留 `entries` 里确实有元数据的标签） */
export function buildPanelSnapshot(
  state: PanelState,
  entries: readonly PersistedPanelTab[]
): PersistedPanelSnapshot | null {
  const entryKeys = new Set(entries.map((entry) => entry.key))
  const present: string[] = []
  for (const group of Object.values(state.groups)) {
    for (const key of group.tabIds) {
      if (entryKeys.has(key) && !present.includes(key)) present.push(key)
    }
  }
  if (present.length === 0) return null
  const tabs = entries.filter((entry) => present.includes(entry.key))
  const aligned = alignToTabs(state, present)
  if (verifyLayout(collectGroupIds(aligned.layout), aligned.layout) !== null) return null
  return {
    version: PANEL_SESSION_VERSION,
    state: aligned,
    tabs
  }
}

/** 解析并修正一份持久化快照；不可用 / 无有效标签时返回 `null` */
export function parsePanelSnapshot(raw: string | null): PersistedPanelSnapshot | null {
  if (!raw) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value) || value.version !== PANEL_SESSION_VERSION) return null
  if (!Array.isArray(value.tabs)) return null

  const entries: PersistedPanelTab[] = []
  const seenKeys = new Set<string>()
  const seenConversations = new Set<string>()
  for (const item of value.tabs) {
    const entry = sanitizeTabEntry(item)
    if (!entry || seenKeys.has(entry.key)) continue
    if (entry.kind === 'conversation' && entry.conversationId !== null) {
      if (seenConversations.has(entry.conversationId)) continue
      seenConversations.add(entry.conversationId)
    }
    seenKeys.add(entry.key)
    entries.push(entry)
  }
  if (entries.length === 0) return null

  const state = sanitizeState(
    value.state,
    entries.map((entry) => entry.key)
  )
  if (!state) return null

  const stateKeys = new Set<string>()
  for (const group of Object.values(state.groups)) {
    for (const key of group.tabIds) stateKeys.add(key)
  }
  const tabs = entries.filter((entry) => stateKeys.has(entry.key))
  if (tabs.length === 0) return null
  return { version: PANEL_SESSION_VERSION, state, tabs }
}

/** 从 localStorage 读快照（读不到 / 坏数据返回 `null`） */
export function readPanelSessionSnapshot(): PersistedPanelSnapshot | null {
  if (typeof window === 'undefined') return null
  try {
    return parsePanelSnapshot(window.localStorage.getItem(PANEL_SESSION_STORAGE_KEY))
  } catch {
    return null
  }
}

export function writePanelSessionSnapshot(snapshot: PersistedPanelSnapshot): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PANEL_SESSION_STORAGE_KEY, JSON.stringify(snapshot))
  } catch {
    // 隐私模式 / 配额满：放弃落盘，不阻塞面板使用
  }
}

export function clearPanelSessionStorage(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(PANEL_SESSION_STORAGE_KEY)
  } catch {
    // 同上
  }
}
