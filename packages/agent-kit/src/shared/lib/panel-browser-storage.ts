/**
 * 会话侧栏「浏览器标签」的跨刷新 / 跨浏览器持久化。
 *
 * 面板现场（`PanelSession`）本身是内存态；但浏览器页面跑在服务端引擎里，刷新 / 换一个
 * 浏览器窗口（含无痕窗口）后引擎还活着，只有侧栏这边的标签镜像没了 —— 表现就是
 * 「刷新后浏览器标签消失，再点一下浏览器又回来了」。
 *
 * 两条存储：
 * - 本地 `fizz.panel.browser.v1`：按主区域标签 key（`chat:<n>`）存，负责同窗口刷新与草稿标签；
 * - 服务端偏好 `fizz.web.browserPanels`：按**真实会话 id** 存浏览器现场，经 `POST /api/prefs`
 *   + state-ws 同步到所有端 —— 无痕窗口 / 另一台浏览器打开同一会话时靠它恢复。
 *
 * 其余现场（终端 / 文件 / git / 预览）不在这里恢复，保持原来的内存态语义。
 */
import { isConversationTabKey } from '@fizz/agent-kit/shared/lib/panel-tabs'
import {
  browserTabKey,
  isBrowserTabKey,
  type BrowserPanelTab,
  type PanelSession
} from '@fizz/agent-kit/shared/lib/panel-session'
import { readPref, writePref } from '@fizz/agent-kit/shared/lib/prefs-sync'

export const BROWSER_PANELS_STORAGE_KEY = 'fizz.panel.browser.v1'
/** 服务端偏好 key（与 localStorage key 相同；见 contracts 的 PREF_KEYS） */
export const BROWSER_PANELS_PREF_KEY = 'fizz.web.browserPanels'
const BROWSER_PANELS_VERSION = 1

export interface PersistedBrowserPanel {
  workspaceId: string
  cwd: string | null
  sideTab: string | null
  lastSideTab: string | null
  tabOrder: string[]
  browserTabs: BrowserPanelTab[]
}

interface BrowserPanelsSnapshot {
  version: number
  panels: Record<string, PersistedBrowserPanel>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitizeBrowserTab(raw: unknown): BrowserPanelTab | null {
  if (!isRecord(raw)) return null
  const id = raw.id
  if (typeof id !== 'string' || !id) return null
  const engineTabId = raw.engineTabId
  if (
    engineTabId !== null &&
    !(typeof engineTabId === 'number' && Number.isInteger(engineTabId) && engineTabId >= 0)
  ) {
    return null
  }
  return {
    id,
    engineTabId,
    title: typeof raw.title === 'string' ? raw.title : '',
    url: typeof raw.url === 'string' ? raw.url : ''
  }
}

function sanitizePanel(raw: unknown): PersistedBrowserPanel | null {
  if (!isRecord(raw) || !Array.isArray(raw.browserTabs)) return null
  const browserTabs: BrowserPanelTab[] = []
  const seenIds = new Set<string>()
  for (const item of raw.browserTabs) {
    const tab = sanitizeBrowserTab(item)
    if (!tab || seenIds.has(tab.id)) continue
    seenIds.add(tab.id)
    browserTabs.push(tab)
  }
  if (browserTabs.length === 0) return null

  const tabKeys = new Set(browserTabs.map((tab) => browserTabKey(tab.id)))
  const pickBrowserKey = (value: unknown): string | null =>
    typeof value === 'string' && isBrowserTabKey(value) && tabKeys.has(value) ? value : null

  const ordered: string[] = []
  if (Array.isArray(raw.tabOrder)) {
    for (const item of raw.tabOrder) {
      if (typeof item !== 'string' || !tabKeys.has(item) || ordered.includes(item)) continue
      ordered.push(item)
    }
  }
  // 漏在顺序表外的浏览器 key 按标签数组顺序补上，保证顺序表完整
  for (const tab of browserTabs) {
    const key = browserTabKey(tab.id)
    if (!ordered.includes(key)) ordered.push(key)
  }

  return {
    workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : '',
    cwd: typeof raw.cwd === 'string' || raw.cwd === null ? raw.cwd : null,
    sideTab: pickBrowserKey(raw.sideTab),
    lastSideTab: pickBrowserKey(raw.lastSideTab),
    tabOrder: ordered,
    browserTabs
  }
}

function buildEntry(panel: PanelSession): PersistedBrowserPanel {
  const tabKeys = new Set(panel.browserTabs.map((tab) => browserTabKey(tab.id)))
  const pickBrowserKey = (value: string | null): string | null =>
    value && isBrowserTabKey(value) && tabKeys.has(value) ? value : null
  const tabOrder = panel.tabOrder.filter((item) => tabKeys.has(item))
  for (const tab of panel.browserTabs) {
    const tabKey = browserTabKey(tab.id)
    if (!tabOrder.includes(tabKey)) tabOrder.push(tabKey)
  }
  return {
    workspaceId: panel.workspaceId,
    cwd: panel.cwd,
    sideTab: pickBrowserKey(panel.sideTab),
    lastSideTab: pickBrowserKey(panel.lastSideTab),
    tabOrder,
    browserTabs: panel.browserTabs.map((tab) => ({
      id: tab.id,
      engineTabId: tab.engineTabId,
      title: tab.title,
      url: tab.url
    }))
  }
}

/** 读本地按标签 key 存的浏览器面板现场（坏数据 / 错版本返回空对象） */
export function readBrowserPanels(): Record<string, PersistedBrowserPanel> {
  if (typeof window === 'undefined') return {}
  let raw: string | null
  try {
    raw = window.localStorage.getItem(BROWSER_PANELS_STORAGE_KEY)
  } catch {
    return {}
  }
  if (!raw) return {}
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!isRecord(value) || value.version !== BROWSER_PANELS_VERSION || !isRecord(value.panels)) {
    return {}
  }
  const out: Record<string, PersistedBrowserPanel> = {}
  for (const [key, item] of Object.entries(value.panels)) {
    if (!isConversationTabKey(key)) continue
    const panel = sanitizePanel(item)
    if (panel) out[key] = panel
  }
  return out
}

/** 读服务端偏好缓存里按会话 id 存的浏览器面板现场（无痕窗口首次为空，等 prefs 快照到达后才有） */
export function readServerBrowserPanels(): Record<string, PersistedBrowserPanel> {
  const raw = readPref(BROWSER_PANELS_PREF_KEY)
  if (!raw) return {}
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!isRecord(value)) return {}
  const out: Record<string, PersistedBrowserPanel> = {}
  for (const [conversationId, item] of Object.entries(value)) {
    if (!conversationId || conversationId.startsWith('chat:')) continue
    const panel = sanitizePanel(item)
    if (panel) out[conversationId] = panel
  }
  return out
}

function writeLocalPanels(panels: Record<string, PersistedBrowserPanel>): void {
  if (typeof window === 'undefined') return
  try {
    if (Object.keys(panels).length === 0) {
      window.localStorage.removeItem(BROWSER_PANELS_STORAGE_KEY)
    } else {
      const snapshot: BrowserPanelsSnapshot = { version: BROWSER_PANELS_VERSION, panels }
      window.localStorage.setItem(BROWSER_PANELS_STORAGE_KEY, JSON.stringify(snapshot))
    }
  } catch {
    // 隐私模式 / 配额满：放弃落盘，不影响面板使用
  }
}

/** 丢掉已经关掉的标签留下的本地浏览器现场，避免以后同 key 复用时串回来 */
export function pruneLocalBrowserPanels(keepKeys: readonly string[]): void {
  const local = readBrowserPanels()
  const keep = new Set(keepKeys)
  const next: Record<string, PersistedBrowserPanel> = {}
  let changed = false
  for (const [key, panel] of Object.entries(local)) {
    if (keep.has(key)) next[key] = panel
    else changed = true
  }
  if (changed) writeLocalPanels(next)
}

/**
 * 写入浏览器面板现场。
 *
 * - 本地按标签 key 保存（同窗口刷新 / 草稿）；
 * - `resolveConversationId` 能把标签映射到真实会话时，同步合并进服务端偏好（跨浏览器）：
 *   该会话开了浏览器 → 写入；该会话的浏览器标签清空 → 删掉这一会话的记录；
 *   未在这个浏览器打开的会话条目保持不动，避免并发窗口互相清场。
 */
export function saveBrowserPanels(
  sessions: Record<string, PanelSession>,
  resolveConversationId?: (tabKey: string) => string | null
): void {
  if (typeof window === 'undefined') return
  const panels: Record<string, PersistedBrowserPanel> = {}
  for (const [key, panel] of Object.entries(sessions)) {
    if (!isConversationTabKey(key) || panel.browserTabs.length === 0) continue
    panels[key] = buildEntry(panel)
  }
  writeLocalPanels(panels)

  if (!resolveConversationId) return
  const remote = readServerBrowserPanels()
  const nextRemote: Record<string, PersistedBrowserPanel> = { ...remote }
  let changed = false
  for (const [key, panel] of Object.entries(sessions)) {
    if (!isConversationTabKey(key)) continue
    const conversationId = resolveConversationId(key)
    if (!conversationId) continue
    if (panel.browserTabs.length === 0) {
      if (conversationId in nextRemote) {
        delete nextRemote[conversationId]
        changed = true
      }
      continue
    }
    const entry = buildEntry(panel)
    if (JSON.stringify(remote[conversationId] ?? null) === JSON.stringify(entry)) continue
    nextRemote[conversationId] = entry
    changed = true
  }
  if (!changed) return
  const serialized = JSON.stringify(nextRemote)
  if (readPref(BROWSER_PANELS_PREF_KEY) === serialized) return
  writePref(BROWSER_PANELS_PREF_KEY, serialized)
}

export function clearBrowserPanelsStorage(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(BROWSER_PANELS_STORAGE_KEY)
  } catch {
    // 同上
  }
}
