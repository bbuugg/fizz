/**
 * 主区域面板标签与布局的持久化编排（localStorage）。
 *
 * 分工：
 * - 快照格式 / 校验修正在 `shared/lib/panel-persistence.ts`（纯函数）；
 * - 这里负责把快照写回运行时（`conversation-tabs` / `tool-tabs` / `panel-store`），
 *   以及订阅三处变化防抖写盘；
 * - 恢复只在启动时跑一次（模块级守卫，覆盖 React StrictMode 的 effect 重放）；
 * - 单标签模式（手机 / 扩展壳）不恢复也不写盘。
 */
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import {
  activeTabKey,
  allTabKeys,
  getPanelState,
  hasPanelTabStrip,
  replacePanelState,
  subscribePanelState
} from '@fizz/agent-kit/shared/lib/panel-store'
import { isConversationTabKey } from '@fizz/agent-kit/shared/lib/panel-tabs'
import {
  getToolTab,
  restoreToolTabs,
  subscribeToolTabs,
  type ToolTab
} from '@fizz/agent-kit/shared/lib/tool-tabs'
import {
  conversationOfTab,
  restoreConversationTabs,
  subscribeConversationTabTargets,
  type RestoredConversationTab
} from '@fizz/agent-kit/features/chat/conversation-tabs'
import { saveActiveConversationId } from '@fizz/agent-kit/shared/lib/stores/slices/conversation/storage'
import {
  buildPanelSnapshot,
  clearPanelSessionStorage,
  readPanelSessionSnapshot,
  sanitizeToolTabForStorage,
  writePanelSessionSnapshot,
  type PersistedPanelTab
} from '@fizz/agent-kit/shared/lib/panel-persistence'

let restored = false
let restoredDrafts = new Set<string>()

/** 本次启动已经从持久化快照恢复出来的草稿存档地址（旧草稿恢复路径据此去重） */
export function restoredPanelDraftScopes(): ReadonlySet<string> {
  return restoredDrafts
}

/**
 * 启动恢复面板标签与布局。返回是否真的恢复了内容。
 *
 * 必须在任何组件读取面板状态之前调用（`AppProvider` 渲染体顶部）：若放到效果里恢复，
 * 首帧会先按空面板渲染（手机单标签壳还会先被自动补的新对话标签抢先）。
 */
export function restorePanelSession(): boolean {
  if (restored) return false
  if (typeof window === 'undefined' || !hasPanelTabStrip()) return false
  restored = true

  const snapshot = readPanelSessionSnapshot()
  if (!snapshot) return false

  const toolEntries: ToolTab[] = []
  const conversationEntries: RestoredConversationTab[] = []
  for (const tab of snapshot.tabs) {
    if (tab.kind === 'conversation') {
      conversationEntries.push({
        key: tab.key,
        conversationId: tab.conversationId,
        ...(tab.sessionId ? { sessionId: tab.sessionId } : {})
      })
    } else {
      toolEntries.push(tab.tool)
    }
  }

  // 先写元数据再替换面板状态：openKeys 变化会触发会话标签回收，目标表必须先就位
  if (toolEntries.length > 0) restoreToolTabs(toolEntries)
  if (conversationEntries.length > 0) restoreConversationTabs(conversationEntries)
  // 正文扫描与布局恢复按同一个 UUID 去重。
  const ids = useAgentStore.getState().sessionIdsByTab
  restoredDrafts = new Set(
    conversationEntries.flatMap(({ key, conversationId }) =>
      conversationId === null && ids[key] ? [ids[key]] : []),
  )
  replacePanelState(snapshot.state)

  // 焦点标签如果是对话标签，把「上次打开的会话」对齐到它，避免启动兜底把另一条会话拉出来
  const focused = activeTabKey(snapshot.state)
  if (focused && isConversationTabKey(focused)) {
    const target = conversationOfTab(focused)
    if (target !== undefined) saveActiveConversationId(target)
  }
  return true
}

function collectSnapshotEntries(): PersistedPanelTab[] {
  const state = getPanelState()
  const ids = useAgentStore.getState().sessionIdsByTab
  const entries: PersistedPanelTab[] = []
  for (const key of allTabKeys(state)) {
    if (isConversationTabKey(key)) {
      const conversationId = conversationOfTab(key)
      if (conversationId === undefined) continue
      const sessionId = conversationId === null ? ids[key] : undefined
      entries.push({
        kind: 'conversation',
        key,
        conversationId,
        ...(sessionId ? { sessionId } : {})
      })
      continue
    }
    const tool = getToolTab(key)
    if (!tool) continue
    const sanitized = sanitizeToolTabForStorage(tool)
    if (sanitized) entries.push({ kind: 'tool', key, tool: sanitized })
  }
  return entries
}

/** 立即把当前面板状态写入 localStorage（无标签时清掉旧快照） */
export function persistPanelSessionNow(): void {
  if (typeof window === 'undefined' || !hasPanelTabStrip()) return
  const snapshot = buildPanelSnapshot(getPanelState(), collectSnapshotEntries())
  if (snapshot) writePanelSessionSnapshot(snapshot)
  else clearPanelSessionStorage()
}

/**
 * 订阅面板 / 工具标签 / 会话指向变化并防抖写盘；页面隐藏或离开时同步 flush。
 * 返回取消订阅函数（StrictMode 的 effect 重放靠它正确解绑）。
 */
export function startPanelSessionPersistence(): () => void {
  if (typeof window === 'undefined' || !hasPanelTabStrip()) return () => {}
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const write = (): void => {
    timer = null
    if (!disposed) persistPanelSessionNow()
  }
  const schedule = (): void => {
    if (disposed || timer !== null) return
    timer = setTimeout(write, 120)
  }
  const flush = (): void => {
    if (disposed) return
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    persistPanelSessionNow()
  }
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') flush()
  }

  const unsubs = [
    subscribePanelState(schedule),
    subscribeToolTabs(schedule),
    subscribeConversationTabTargets(schedule)
  ]
  window.addEventListener('pagehide', flush)
  window.addEventListener('beforeunload', flush)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    disposed = true
    if (timer !== null) clearTimeout(timer)
    for (const unsubscribe of unsubs) unsubscribe()
    window.removeEventListener('pagehide', flush)
    window.removeEventListener('beforeunload', flush)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
