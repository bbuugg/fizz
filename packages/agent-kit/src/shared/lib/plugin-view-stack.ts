/**
 * 手机版插件的**页内视图栈**。
 *
 * 手机壳是单标签（`panel-store` 的 `setSingleTabMode`），主区域没有标签条；插件通过
 * `ctx.openView({ surfaceId, params })` 从列表进详情时，如果还走桌面那套「开新标签」，
 * 单标签替换会把上一页直接摘掉，返回只能回到插件列表。这里给它一条页面栈：
 *
 * - 插件列表打开的根页面 = 栈底；
 * - `openView` push 一页，上一页常驻挂载并隐藏（保留输入 / 滚动 / 定时器状态）；
 * - 返回先 pop，只有回到栈底才真正离开插件标签；
 * - pop 掉的页面先放进 `closing`，等外部退场动画落定后再卸载，避免退场帧里做重清理。
 *
 * 栈按主区域的**插件标签 key**（`plugin:<n>`）索引。标签关闭后由 `PanelView` 调
 * `prunePluginViewStacks` 统一回收（不在 React 卸载里立即清，StrictMode 下会被误清）。
 */
import { useSyncExternalStore } from 'react'

export type PluginViewParams = Record<string, string | number | boolean>

export interface PluginViewEntry {
  /** 栈内唯一 id（只用于 React key / 标题 / 守卫归属，不是标签 key） */
  id: number
  pluginId: string
  surfaceId: string
  params?: PluginViewParams
  /** 标签上的短名 */
  label: string
  /** 悬停提示 / 更完整描述 */
  title: string
}

export interface PluginViewRoot {
  pluginId: string
  surfaceId: string
  params?: PluginViewParams
  label: string
  title: string
}

export interface PluginViewStackSnapshot {
  /** 当前有效栈（从底到顶），最后一页是可见页 */
  active: readonly PluginViewEntry[]
  /** 实际挂载的页：active + 刚 pop、仍挂着等清理的页（后者隐藏） */
  rendered: readonly PluginViewEntry[]
}

/** popped 页面的卸载延迟（略长于 SwipeBackLayer / 页面退场时长） */
export const PLUGIN_VIEW_LEAVE_MS = 360

interface StoredStack {
  active: PluginViewEntry[]
  closing: PluginViewEntry[]
  snapshot: PluginViewStackSnapshot
  timers: Map<number, ReturnType<typeof setTimeout>>
}

const EMPTY_SNAPSHOT: PluginViewStackSnapshot = { active: [], rendered: [] }
const stacks = new Map<string, StoredStack>()
const listeners = new Set<() => void>()

/**
 * 是否启用在「插件标签内部」维护视图栈。
 *
 * 只由手机壳在 `main.tsx` 启动时打开（与 `setSingleTabMode(true)` 同一个位置）。
 * 扩展虽然也是单标签，但它没有内容屏返回链路，默认不打开，避免把 openView 的
 * 新标签语义改成压栈后返回不了。
 */
let stackMode = false
export function setPluginViewStackMode(on: boolean): void {
  stackMode = on
}
export function isPluginViewStackMode(): boolean {
  return stackMode
}

/** 每个栈页自己的关闭 / 刷新守卫（`PluginClientSurface` 登记；按 entry id 而不是 tabKey 归属） */
type PluginViewGuard = () => boolean | Promise<boolean>
const closeGuards = new Map<number, () => PluginViewGuard | null>()

/**
 * 为一个栈页登记关闭守卫的取值器（表面组件持有 `closeGuardRef`，插件可以在生命周期里
 * 反复 `setCloseGuard`；取值器始终读当前那份）。返回注销函数。
 */
export function registerPluginViewCloseGuard(
  entryId: number,
  getGuard: () => PluginViewGuard | null
): () => void {
  closeGuards.set(entryId, getGuard)
  return () => {
    if (closeGuards.get(entryId) === getGuard) closeGuards.delete(entryId)
  }
}

/**
 * 问某个插件标签当前活动栈里所有页面的关闭守卫（从栈顶向栈底）。
 *
 * 任何一个拒绝或抛错都按取消处理，与 `tab-close.ts` 同一条纪律。
 */
export async function askPluginViewCloseGuards(tabKey: string): Promise<boolean> {
  const stack = stacks.get(tabKey)
  if (!stack) return true
  for (const entry of [...stack.active].reverse()) {
    const guard = closeGuards.get(entry.id)?.()
    if (!guard) continue
    try {
      if (!(await guard())) return false
    } catch {
      return false
    }
  }
  return true
}

let seq = 0

function paramsKeyOf(params?: PluginViewParams): string {
  return params ? JSON.stringify(params) : ''
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

function refresh(stack: StoredStack): void {
  stack.snapshot = {
    active: stack.active,
    rendered: stack.closing.length > 0 ? [...stack.active, ...stack.closing] : stack.active
  }
}

function makeEntry(input: PluginViewRoot): PluginViewEntry {
  return {
    id: ++seq,
    pluginId: input.pluginId,
    surfaceId: input.surfaceId,
    ...(input.params ? { params: input.params } : {}),
    label: input.label,
    title: input.title
  }
}

function clearStackTimers(stack: StoredStack): void {
  for (const timer of stack.timers.values()) clearTimeout(timer)
  stack.timers.clear()
}

function dropStackGuards(stack: StoredStack): void {
  for (const entry of [...stack.active, ...stack.closing]) closeGuards.delete(entry.id)
}

/**
 * 初始化某个插件标签的栈底（幂等）。
 *
 * 放在 `PluginTabContent` 渲染前同步调用：首次渲染就要拿到根页面，不能等 effect
 * 后再多一帧空白。`strictMode` 下重复调用也只会看到已存在的同一栈底。
 */
export function ensurePluginViewStack(tabKey: string, root: PluginViewRoot): void {
  const existing = stacks.get(tabKey)
  if (existing) {
    const bottom = existing.active[0]
    if (
      bottom &&
      bottom.pluginId === root.pluginId &&
      bottom.surfaceId === root.surfaceId &&
      paramsKeyOf(bottom.params) === paramsKeyOf(root.params)
    ) {
      return
    }
    clearStackTimers(existing)
    dropStackGuards(existing)
  }
  const entry = makeEntry(root)
  const stack: StoredStack = {
    active: [entry],
    closing: [],
    snapshot: EMPTY_SNAPSHOT,
    timers: new Map()
  }
  refresh(stack)
  stacks.set(tabKey, stack)
  // 这段在渲染期调用（首次 render 就要拿到根页），不能通知订阅者触发
  // 「渲染中 setState」警告；需要读最新值的组件紧接着就会读 snapshot。
}

export function getPluginViewStackSnapshot(tabKey: string): PluginViewStackSnapshot {
  return stacks.get(tabKey)?.snapshot ?? EMPTY_SNAPSHOT
}

/** 订阅某个插件标签的视图栈（`PluginTabContent` 与手机顶栏读）。 */
export function usePluginViewStackState(tabKey: string): PluginViewStackSnapshot {
  return useSyncExternalStore(
    subscribe,
    () => getPluginViewStackSnapshot(tabKey),
    () => EMPTY_SNAPSHOT
  )
}

/**
 * 插件 `ctx.openView` 压入一页。
 *
 * 同一面 + 同一份 params 已经在栈顶时视为同一次打开（不重复堆叠）——否则插件从列表
 * 触发一次重渲染又调 `openView` 就会无限叠页。
 */
export function pushPluginView(
  tabKey: string,
  view: Omit<PluginViewEntry, 'id'>
): boolean {
  let stack = stacks.get(tabKey)
  if (!stack) {
    // 理论上不会走到（根页面先 ensure）；兜底把这次打开的页当根
    stack = {
      active: [makeEntry(view)],
      closing: [],
      snapshot: EMPTY_SNAPSHOT,
      timers: new Map()
    }
    refresh(stack)
    stacks.set(tabKey, stack)
    emit()
    return true
  }
  const top = stack.active[stack.active.length - 1]
  if (
    top &&
    top.pluginId === view.pluginId &&
    top.surfaceId === view.surfaceId &&
    paramsKeyOf(top.params) === paramsKeyOf(view.params)
  ) {
    return false
  }
  stack.active = [...stack.active, makeEntry(view)]
  refresh(stack)
  emit()
  return true
}

/**
 * 返回上一页。栈底返回 `false`（由手机壳离开内容屏并关闭插件标签）。
 *
 * pop 掉的页先留在 `closing` 里隐藏挂载，延迟 `PLUGIN_VIEW_LEAVE_MS` 再卸载。
 */
export function popPluginView(tabKey: string): boolean {
  const stack = stacks.get(tabKey)
  if (!stack || stack.active.length <= 1) return false
  const popped = stack.active[stack.active.length - 1]
  stack.active = stack.active.slice(0, -1)
  stack.closing = [...stack.closing, popped]
  refresh(stack)
  const timer = setTimeout(() => {
    const current = stacks.get(tabKey)
    if (!current) return
    current.timers.delete(popped.id)
    const next = current.closing.filter((entry) => entry.id !== popped.id)
    if (next.length === current.closing.length) return
    current.closing = next
    refresh(current)
    emit()
  }, PLUGIN_VIEW_LEAVE_MS)
  stack.timers.set(popped.id, timer)
  emit()
  return true
}

/** 当前有效栈顶（无栈时返回 null） */
export function activePluginView(tabKey: string): PluginViewEntry | null {
  const stack = stacks.get(tabKey)
  if (!stack || stack.active.length === 0) return null
  return stack.active[stack.active.length - 1]
}

/** 插件调 `ctx.setTitle`：只更新对应页自己的标题，活动页变化时由宿主写回标签。 */
export function setPluginViewTitle(tabKey: string, entryId: number, title: string): void {
  const stack = stacks.get(tabKey)
  if (!stack) return
  const next = title.trim()
  if (!next) return
  let changed = false
  const update = (entry: PluginViewEntry): PluginViewEntry => {
    if (entry.id !== entryId) return entry
    // 与 setToolTabTitle 同口径：插件的 setTitle 同时作用于标签短名与完整标题
    if (entry.label === next && entry.title === next) return entry
    changed = true
    return { ...entry, label: next, title: next }
  }
  stack.active = stack.active.map(update)
  stack.closing = stack.closing.map(update)
  if (!changed) return
  refresh(stack)
  emit()
}

/** 标签关闭 / 被替换后回收对应的栈（连同未触发的卸载定时器）。 */
export function prunePluginViewStacks(openKeys: readonly string[]): void {
  if (stacks.size === 0) return
  const alive = new Set(openKeys)
  let removed = false
  for (const key of [...stacks.keys()]) {
    if (alive.has(key)) continue
    const stack = stacks.get(key)!
    clearStackTimers(stack)
    dropStackGuards(stack)
    stacks.delete(key)
    removed = true
  }
  if (removed) emit()
}

/** 测试用：清空全部栈并取消定时器 */
export function resetPluginViewStacks(): void {
  for (const stack of stacks.values()) {
    clearStackTimers(stack)
    dropStackGuards(stack)
  }
  stacks.clear()
  closeGuards.clear()
  seq = 0
  emit()
}
