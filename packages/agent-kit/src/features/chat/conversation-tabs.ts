"use client";

/**
 * 会话功能自己的标签指向状态。
 *
 * 面板壳层只知道标签 key 和布局；只有会话功能知道一颗会话标签当前是否已经
 * 绑定了业务会话。`null` 是会话内容的「新对话」状态，不是面板布局的一种标签。
 * 因此从新对话发出第一条消息时，只更新这里的指向，标签 key 和内容实例都不变。
 */
import { useSyncExternalStore } from 'react'
import { chatTabKey } from '@fizz/agent-kit/shared/lib/panel-tabs'
import {
  activeTabKey,
  allTabKeys,
  ensureTab,
  openTab,
  openTabKeys,
  subscribeOpenTabKeys,
  useOpenTabsVersion
} from '@fizz/agent-kit/shared/lib/panel-store'

type ConversationTarget = string | null

const targets = new Map<string, ConversationTarget>()
const listeners = new Set<() => void>()
let chatSeq = 0
let targetVersion = 0
type DraftEvent = { tabKey: string } & (
  | { type: 'open'; sessionId?: string }
  | { type: 'drop'; boundConversationId?: string }
)
const draftListeners = new Set<(event: DraftEvent) => void>()

/** store 装配层接草稿生命周期；这里不反向导入 store 单例，避免创建 slice 时循环初始化。 */
export function subscribeConversationDrafts(listener: (event: DraftEvent) => void): () => void {
  draftListeners.add(listener)
  return () => { draftListeners.delete(listener) }
}

function emitDraft(event: DraftEvent): void {
  for (const listener of draftListeners) listener(event)
}

function emit(): void {
  targetVersion += 1
  for (const listener of listeners) listener()
}

/** 订阅标签指向变化（持久化写盘等非渲染消费方用）。 */
export function subscribeConversationTabTargets(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export interface RestoredConversationTab {
  key: string
  conversationId: string | null
  /** 草稿的跨刷新存档作用域，只有草稿标签有 */
  sessionId?: string
}

/**
 * 启动恢复：按持久化的 key 与指向重建会话标签（布局由 panel-store 一并替换）。
 *
 * 不走 `openConversationTab`：那条路按会话去重并重新分配 key，会把持久化布局里的
 * 标签身份全换掉。这里只填目标表、补发草稿 open 事件（让 store 建回草稿现场），
 * 并把 `chatSeq` 顶到已恢复的最大序号，后续新建不会撞 key。
 */
export function restoreConversationTabs(entries: readonly RestoredConversationTab[]): void {
  let changed = false
  for (const entry of entries) {
    const key = entry?.key
    if (!key || !key.startsWith('chat:') || targets.has(key)) continue
    const seq = Number(key.slice('chat:'.length))
    if (Number.isInteger(seq) && seq > chatSeq) chatSeq = seq
    targets.set(key, entry.conversationId)
    changed = true
    if (entry.conversationId === null) {
      emitDraft({ type: 'open', tabKey: key, sessionId: entry.sessionId })
    }
  }
  if (changed) emit()
}

/** Remove targets for labels that have left the panel. */
export function pruneClosedConversationTabs(
  openKeys: readonly string[] = openTabKeys()
): number {
  const open = new Set(openKeys)
  let removed = 0
  for (const key of targets.keys()) {
    if (!open.has(key)) {
      targets.delete(key)
      emitDraft({ type: 'drop', tabKey: key })
      removed += 1
    }
  }
  return removed
}

subscribeOpenTabKeys((openKeys) => {
  if (pruneClosedConversationTabs(openKeys) > 0) emit()
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function isOpen(key: string): boolean {
  return openTabKeys().includes(key)
}

/** 会话标签指向的业务会话；`null` 是新对话内容，`undefined` 不是会话标签。 */
export function conversationOfTab(key: string): string | null | undefined {
  if (!isOpen(key)) return undefined
  return targets.get(key)
}

/** 某条会话当前所在的标签。 */
export function tabOfConversation(conversationId: string | null): string | null {
  if (!conversationId) return null
  for (const key of openTabKeys()) {
    if (targets.get(key) === conversationId) return key
  }
  return null
}

/** 任一打开的草稿（仅用于判断有无草稿；操作目标必须用焦点或显式标签 key）。 */
export function newConversationTabKey(): string | null {
  for (const key of openTabKeys()) {
    if (targets.get(key) === null) return key
  }
  return null
}

/** 会话功能的订阅版指向查询。面板布局变更也会触发一次快照更新。 */
export function useConversationTabsVersion(): number {
  useOpenTabsVersion()
  return useSyncExternalStore(subscribe, () => targetVersion, () => 0)
}

/** 会话功能的订阅版指向查询。面板布局变更也会触发一次快照更新。 */
export function useTabConversation(key: string): string | null | undefined {
  useConversationTabsVersion()
  return useSyncExternalStore(subscribe, () => conversationOfTab(key), () => undefined)
}

/** 某条会话标签的订阅版查询。 */
export function useTabOfConversation(conversationId: string | null): string | null {
  useConversationTabsVersion()
  return useSyncExternalStore(subscribe, () => tabOfConversation(conversationId), () => null)
}

function addConversationTab(target: ConversationTarget, focus: boolean, sessionId?: string): string {
  const key = chatTabKey(++chatSeq)
  targets.set(key, target)
  if (target === null) emitDraft({ type: 'open', tabKey: key, sessionId })
  if (focus) openTab(key)
  else ensureTab(key)
  return key
}

/** 打开（或切到）一条已有会话；一条会话最多一颗标签。 */
export function openConversationTab(conversationId: string): string {
  const existing = tabOfConversation(conversationId)
  if (existing) {
    openTab(existing)
    return existing
  }
  return addConversationTab(conversationId, true)
}

/** 只有启动恢复传入原 UUID；普通新建不继承其他会话的正文。 */
export function openNewConversationTab(sessionId?: string): string {
  return addConversationTab(null, true, sessionId)
}

/** 将某颗仍处于新对话状态的标签绑定到一条新建会话。 */
export function bindConversationTab(
  conversationId: string,
  expectedTabKey?: string
): 'bound' | 'already-open' | 'no-source' {
  if (tabOfConversation(conversationId)) return 'already-open'
  const source = expectedTabKey ?? activeTabKey()
  if (!source || conversationOfTab(source) !== null) return 'no-source'
  targets.set(source, conversationId)
  emitDraft({ type: 'drop', tabKey: source, boundConversationId: conversationId })
  emit()
  return 'bound'
}

/**
 * 当前会话变化后的标签对齐。来源标签由会话功能提供，壳层不猜测哪颗标签是新对话。
 */
export function alignConversationTab(
  conversationId: string,
  opts: { sourceTab?: { tabKey: string | null } | null; focus?: boolean }
): void {
  if (tabOfConversation(conversationId)) return
  if (opts.sourceTab) {
    const sourceTab = opts.sourceTab.tabKey
    if (sourceTab && bindConversationTab(conversationId, sourceTab) === 'bound') return
    addConversationTab(conversationId, activeTabKey() === null)
    return
  }
  const newTab = activeTabKey()
  if (newTab && conversationOfTab(newTab) === null) {
    bindConversationTab(conversationId, newTab)
    return
  }
  addConversationTab(conversationId, opts.focus !== false)
}

/** 指向已不存在会话的标签，由应用层在会话清单确认后裸关。 */
export function staleConversationTabs(alive: ReadonlySet<string>): string[] {
  return allTabKeys().filter((key) => {
    const target = conversationOfTab(key)
    return typeof target === 'string' && !alive.has(target)
  })
}
