"use client";

/**
 * 面板操作菜单的登记表：**每个面板自己注册自己的操作项**，壳层（标签条右端那颗唯一入口、
 * 手机顶栏）只按「当前活动标签」取对应那一份来显示 —— 切标签就自动换成那个面板注册的菜单。
 *
 * ## 为什么是模块级 store，而不是面板贡献里的一个组件
 *
 * 菜单入口画在**壳层**（`PanelGroupHeader` / `MobileAppBar`），但操作项依赖面板内部的
 * 运行时状态（会话的侧栏开没开、终端列表、快捷功能、工作区路径…）。把这些状态全提到
 * 贡献层会多出一套平行订阅，还要处理「标签常挂载、非活动标签也在渲染」的重复状态。
 *
 * 反过来让面板内容在渲染时**登记**一份操作项：面板本来就在那个状态里，`useMemo` 出来
 * 登记一次即可；壳层只读登记表。标签常挂载 ⇒ 后台标签的菜单也已经在表里，切换标签
 * 立刻就有得显示，不需要等面板重新渲染。
 *
 * ## 约定
 *
 * - 操作项数组必须**引用稳定**（用 `useMemo`）：壳层用 `useSyncExternalStore` 订阅，
 *   每次登记都换新数组会让标签条在流式输出期间跟着每一帧重渲染；
 * - 卸载时只清掉**自己登记的那一份**（比对引用），避免旧面板的清理把新面板刚登记的
 *   菜单删掉；
 * - 没有任何登记项的面板不显示入口（壳层按 `items.length === 0` 判空）。
 */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import type { PullOutMenuItem } from '@fizz/ui/pull-out-menu'

export type PanelActionBadgeTone = 'primary' | 'muted' | 'danger'

/**
 * 入口徽标描述对象：
 * - `content` 为数字时参与菜单内所有数字徽标的累加；
 * - 其它内容作为自定义徽标直接展示（为后续「状态点 / 文案 / 判断」留口）。
 */
export interface PanelActionBadgeSpec {
  content: ReactNode
  tone?: PanelActionBadgeTone
  /** 数字上限，超过时显示 `${max}+`（默认 99） */
  max?: number
  /** 悬浮提示 / 无障碍说明 */
  label?: string
}

/** 面板操作项可声明的入口徽标：数字会累加，字符串 / 描述对象按自定义徽标展示 */
export type PanelActionBadge = number | string | PanelActionBadgeSpec

export type PanelActionItem = PullOutMenuItem & {
  /** 入口右上角徽标；`false` / `null` / `undefined` 不显示 */
  badge?: PanelActionBadge | false | null
}

/** 汇总后的入口徽标 */
export interface PanelEntryBadge {
  content: ReactNode
  tone: PanelActionBadgeTone
  label?: string
}

interface NormalizedBadge {
  numeric?: number
  tone?: PanelActionBadgeTone
  max?: number
  label?: string
  custom?: PanelEntryBadge
}

function normalizeBadge(
  badge: PanelActionBadge | false | null | undefined
): NormalizedBadge | null {
  if (badge === undefined || badge === null || badge === false) return null
  if (typeof badge === 'number') {
    return Number.isFinite(badge) && badge > 0 ? { numeric: badge } : null
  }
  if (typeof badge === 'string') {
    return badge ? { custom: { content: badge, tone: 'primary' } } : null
  }
  const { content, tone, label, max } = badge
  if (content === undefined || content === null || content === false || content === '') return null
  if (typeof content === 'number') {
    return Number.isFinite(content) && content > 0 ? { numeric: content, tone, label, max } : null
  }
  return { custom: { content, tone: tone ?? 'primary', label } }
}

/**
 * 汇总菜单项声明的入口徽标（含子菜单）：
 * - 数字徽标累加，默认上限 99（超过显示 `99+`）；
 * - 存在自定义徽标时按声明顺序取第一颗（自定义状态优先于数字汇总）。
 */
export function resolvePanelEntryBadge(items: PanelActionItem[]): PanelEntryBadge | null {
  let total = 0
  let numericTone: PanelActionBadgeTone | undefined
  let numericMax: number | undefined
  let numericLabel: string | undefined
  let custom: PanelEntryBadge | null = null

  const visit = (list: PanelActionItem[]): void => {
    for (const item of list) {
      if (item.kind === 'separator' || item.kind === 'label') continue
      const normalized = normalizeBadge(item.badge)
      if (normalized?.numeric !== undefined) {
        total += normalized.numeric
        numericTone ??= normalized.tone
        numericLabel ??= normalized.label
        if (normalized.max !== undefined) numericMax = Math.max(numericMax ?? 0, normalized.max)
      } else if (normalized?.custom && !custom) {
        custom = normalized.custom
      }
      if (item.children?.length) visit(item.children)
    }
  }
  visit(items)

  if (custom) return custom
  if (total <= 0) return null
  const max = numericMax ?? 99
  return {
    content: total > max ? `${max}+` : total,
    tone: numericTone ?? 'primary',
    label: numericLabel
  }
}

const EMPTY: PanelActionItem[] = []
const store = new Map<string, PanelActionItem[]>()
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  version += 1
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 登记 / 更新某个标签的面板操作项 */
export function setPanelActions(tabKey: string, items: PanelActionItem[]): void {
  if (items.length === 0) {
    if (!store.delete(tabKey)) return
  } else {
    if (store.get(tabKey) === items) return
    store.set(tabKey, items)
  }
  emit()
}

/**
 * 注销某个标签的面板操作项。传了 `items` 时只在当前登记的仍是这一份时才删
 * （防「旧 effect 的清理删掉新 effect 的登记」）。
 */
export function clearPanelActions(tabKey: string, items?: PanelActionItem[]): void {
  if (items !== undefined && store.get(tabKey) !== items) return
  if (!store.delete(tabKey)) return
  emit()
}

/** 读某个标签当前登记的菜单项（没有登记时返回同一个空数组引用） */
export function getPanelActions(tabKey: string | null | undefined): PanelActionItem[] {
  if (!tabKey) return EMPTY
  return store.get(tabKey) ?? EMPTY
}

/** 订阅某个标签的菜单项（壳层用） */
export function usePanelActions(tabKey: string | null | undefined): PanelActionItem[] {
  return useSyncExternalStore(
    subscribe,
    () => getPanelActions(tabKey),
    () => EMPTY
  )
}

/** 面板内容侧：登记自己的操作项，`tabKey` / `items` 变化时更新，卸载时清掉 */
export function useRegisterPanelActions(tabKey: string | null, items: PanelActionItem[]): void {
  useEffect(() => {
    if (!tabKey) return
    setPanelActions(tabKey, items)
    return () => clearPanelActions(tabKey, items)
  }, [tabKey, items])
}

/** 测试用：清空登记表（同时通知订阅者） */
export function resetPanelActions(): void {
  if (store.size === 0) return
  store.clear()
  emit()
}

/** 测试用：当前登记版本号（订阅回调触发次数可断言） */
export function panelActionsVersion(): number {
  return version
}
