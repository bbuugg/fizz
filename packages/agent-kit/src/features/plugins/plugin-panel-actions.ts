"use client";

/**
 * 插件登记的面板操作项：与宿主 `panel-actions.ts` 同一套菜单，但由插件前端半通过
 * `ctx.setPanelActions` 主动登记，再和宿主自带的刷新 / 设置合并。
 *
 * 按 `tabKey` + 视图栈条目 id 分开存：手机版插件视图栈里多页共用同一个标签 key，
 * 隐藏页仍常驻挂载，不能让它们的登记盖住栈顶页的菜单。
 */
import { useSyncExternalStore } from 'react'
import type { PluginPanelActionItem } from './plugin-client'

const EMPTY: PluginPanelActionItem[] = []
const store = new Map<string, PluginPanelActionItem[]>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 生成登记键：普通标签 `viewEntryId` 为 undefined，手机版视图栈按栈条目区分 */
export function pluginPanelActionsKey(tabKey: string, viewEntryId?: number): string {
  return `${tabKey}\u0000${viewEntryId ?? ''}`
}

export function setPluginPanelActions(key: string, items: PluginPanelActionItem[]): void {
  if (items.length === 0) {
    if (!store.delete(key)) return
  } else {
    if (store.get(key) === items) return
    store.set(key, items)
  }
  emit()
}

export function clearPluginPanelActions(key: string, items?: PluginPanelActionItem[]): void {
  if (items !== undefined && store.get(key) !== items) return
  if (!store.delete(key)) return
  emit()
}

export function getPluginPanelActions(key: string | null | undefined): PluginPanelActionItem[] {
  if (!key) return EMPTY
  return store.get(key) ?? EMPTY
}

export function usePluginPanelActions(key: string | null | undefined): PluginPanelActionItem[] {
  return useSyncExternalStore(
    subscribe,
    () => getPluginPanelActions(key),
    () => EMPTY
  )
}

/** 测试用：清空登记表 */
export function resetPluginPanelActions(): void {
  if (store.size === 0) return
  store.clear()
  emit()
}
