"use client";

/**
 * 手机版会话列表的动画容器：重排走 FLIP，新增 / 移除走高度 + 淡入淡出。
 *
 * React 在数据消失的同一拍就会卸载节点，所以被移除的行在这里留成「退场快照」，
 * 等收起动画播完再真正删掉。退场行停在原来的位置、下面由高度收缩自然补位；
 * 入场行从 0 高度撑开、下面的行被顺势推开 —— 这两种都不再额外做 FLIP，否则位移
 * 会被算两遍。只有「成员不变、顺序变了」（置顶 / 取消置顶）才需要 FLIP。
 *
 * 减少动态效果时一律直接切换，不挂任何动画（与项目图标的流光环同一口径）。
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

const ENTER_MS = 220
const EXIT_MS = 180
const FLIP_MS = 260
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

export interface MobileAnimatedEntry<T> {
  key: string
  item: T
  /** 本次 commit 才出现：从 0 高度撑开 */
  entering: boolean
  /** 已经从 items 移除：留在 DOM 里收尾，播完再删 */
  exiting: boolean
}

/**
 * 把新的 `items` 与上一轮渲染的条目合并：新成员标 `entering`，消失的成员保留为
 * `exiting` 并插回它原来的位置。已经处于退场中的条目继续留在 DOM 里，不重启动画。
 */
export function reconcileMobileAnimatedEntries<T>(
  prev: readonly MobileAnimatedEntry<T>[],
  items: readonly T[],
  getKey: (item: T) => string
): MobileAnimatedEntry<T>[] {
  const prevByKey = new Map(prev.map((entry) => [entry.key, entry]))
  const currentKeys = new Set<string>()
  const current: MobileAnimatedEntry<T>[] = items.map((item) => {
    const key = getKey(item)
    currentKeys.add(key)
    const prior = prevByKey.get(key)
    if (!prior) return { key, item, entering: true, exiting: false }
    // 退场中途又被加回来：直接回到自然高度，不再重播一遍入场
    if (prior.exiting) return { key, item, entering: false, exiting: false }
    return { key, item, entering: prior.entering, exiting: false }
  })
  const exiting = prev.filter((entry) => !currentKeys.has(entry.key))
  if (exiting.length === 0) return current

  const result = [...current]
  for (const entry of exiting) {
    const prevIndex = prev.findIndex((candidate) => candidate.key === entry.key)
    let insertAt = result.length
    for (let i = prevIndex + 1; i < prev.length; i++) {
      const successorIndex = result.findIndex(
        (candidate) => candidate.key === prev[i].key
      )
      if (successorIndex !== -1) {
        insertAt = successorIndex
        break
      }
    }
    result.splice(
      insertAt,
      0,
      entry.exiting ? entry : { ...entry, entering: false, exiting: true }
    )
  }
  return result
}

type RowAnimation = { kind: 'enter' | 'exit' | 'flip'; animation: Animation }

export interface MobileAnimatedListProps<T> {
  items: readonly T[]
  getKey: (item: T) => string
  renderItem: (item: T, state: { exiting: boolean }) => ReactNode
  className?: string
  /** 全部行都收尾完（或本来就是空）才出现，避免最后一行离场动画被空态顶掉 */
  empty?: ReactNode
  reducedMotion?: boolean
}

export function MobileAnimatedList<T>({
  items,
  getKey,
  renderItem,
  className,
  empty,
  reducedMotion = false
}: MobileAnimatedListProps<T>) {
  const [entries, setEntries] = useState<MobileAnimatedEntry<T>[]>(() =>
    items.map((item) => ({ key: getKey(item), item, entering: false, exiting: false }))
  )
  const [trackedItems, setTrackedItems] = useState(items)
  if (items !== trackedItems) {
    setTrackedItems(items)
    setEntries((prev) => reconcileMobileAnimatedEntries(prev, items, getKey))
  }

  const containerRef = useRef<HTMLDivElement>(null)
  const rowElsRef = useRef(new Map<string, HTMLDivElement>())
  const rowAnimationsRef = useRef(new Map<string, RowAnimation>())
  const prevLayoutRef = useRef<{
    keys: string[]
    tops: Map<string, number>
  } | null>(null)

  useEffect(
    () => () => {
      for (const record of rowAnimationsRef.current.values()) record.animation.cancel()
      rowAnimationsRef.current.clear()
    },
    []
  )

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const cancelRow = (key: string): void => {
      const record = rowAnimationsRef.current.get(key)
      if (!record) return
      record.animation.cancel()
      rowAnimationsRef.current.delete(key)
    }
    const cancelAll = (): void => {
      for (const key of Array.from(rowAnimationsRef.current.keys())) cancelRow(key)
    }

    const entryByKey = new Map(entries.map((entry) => [entry.key, entry]))
    // 已经从状态里消失的节点：把残留动画清掉
    for (const key of Array.from(rowAnimationsRef.current.keys())) {
      if (!entryByKey.has(key)) cancelRow(key)
    }
    // 状态里的进出场标记与正在跑的动画对不上（例如退场中途又被加回来）就取消重来
    for (const entry of entries) {
      const record = rowAnimationsRef.current.get(entry.key)
      if (!record) continue
      const expectedKind = entry.exiting
        ? 'exit'
        : entry.entering
          ? 'enter'
          : record.kind === 'flip'
            ? 'flip'
            : null
      if (record.kind !== expectedKind) cancelRow(entry.key)
    }

    if (reducedMotion) {
      cancelAll()
      if (entries.some((entry) => entry.entering || entry.exiting)) {
        setEntries((prev) =>
          prev
            .filter((entry) => !entry.exiting)
            .map((entry) =>
              entry.entering ? { ...entry, entering: false } : entry
            )
        )
        return
      }
      prevLayoutRef.current = null
      return
    }

    // 测量前先把还在跑的位移撤掉，否则 rect 里会混进正在跑的 transform
    for (const [key, record] of Array.from(rowAnimationsRef.current)) {
      if (record.kind === 'flip') cancelRow(key)
    }

    const hasTransition = entries.some((entry) => entry.entering || entry.exiting)
    if (hasTransition) {
      const metrics = new Map<string, { height: number; paddingBottom: number }>()
      for (const entry of entries) {
        if (!entry.entering && !entry.exiting) continue
        if (rowAnimationsRef.current.has(entry.key)) continue
        const el = rowElsRef.current.get(entry.key)
        if (!el || !el.isConnected) continue
        metrics.set(entry.key, {
          height: el.getBoundingClientRect().height,
          paddingBottom: Number.parseFloat(getComputedStyle(el).paddingBottom) || 0
        })
      }
      for (const entry of entries) {
        if (!entry.entering && !entry.exiting) continue
        if (rowAnimationsRef.current.has(entry.key)) continue
        const el = rowElsRef.current.get(entry.key)
        const box = metrics.get(entry.key)
        if (!el || !box) continue
        const key = entry.key
        const exiting = entry.exiting
        const animation = el.animate(
          exiting
            ? [
                {
                  height: `${box.height}px`,
                  paddingBottom: `${box.paddingBottom}px`,
                  opacity: 1
                },
                { height: '0px', paddingBottom: '0px', opacity: 0 }
              ]
            : [
                { height: '0px', paddingBottom: '0px', opacity: 0 },
                {
                  height: `${box.height}px`,
                  paddingBottom: `${box.paddingBottom}px`,
                  opacity: 1
                }
              ],
          {
            duration: exiting ? EXIT_MS : ENTER_MS,
            easing: EASE,
            fill: 'both'
          }
        )
        rowAnimationsRef.current.set(key, {
          kind: exiting ? 'exit' : 'enter',
          animation
        })
        // 播完不在这里 cancel：让终态填满到 React 把状态改完，下一次 layout
        // effect 再统一回收，避免中间某一帧闪回自然高度。
        animation.onfinish = () => {
          if (rowAnimationsRef.current.get(key)?.animation !== animation) return
          if (exiting) {
            setEntries((prev) =>
              prev.filter((item) => !(item.key === key && item.exiting))
            )
          } else {
            setEntries((prev) =>
              prev.map((item) =>
                item.key === key && item.entering
                  ? { ...item, entering: false }
                  : item
              )
            )
          }
        }
      }
      // 进出场过程中下面行的位移由高度变化自然带动，基准等收尾后再重建
      prevLayoutRef.current = null
      // 找不到节点（例如被隐藏的容器）时别把退场快照永远留在状态里
      const stuck = entries.filter(
        (entry) =>
          (entry.entering || entry.exiting) &&
          !rowAnimationsRef.current.has(entry.key)
      )
      if (stuck.length > 0) {
        const stuckKeys = new Set(stuck.map((entry) => entry.key))
        setEntries((prev) =>
          prev
            .filter((entry) => !(entry.exiting && stuckKeys.has(entry.key)))
            .map((entry) =>
              entry.entering && stuckKeys.has(entry.key)
                ? { ...entry, entering: false }
                : entry
            )
        )
      }
      return
    }

    const currentKeys = entries.map((entry) => entry.key)
    const containerTop = container.getBoundingClientRect().top
    const tops = new Map<string, number>()
    for (const key of currentKeys) {
      const el = rowElsRef.current.get(key)
      if (!el || !el.isConnected) continue
      tops.set(key, el.getBoundingClientRect().top - containerTop)
    }
    const prev = prevLayoutRef.current
    prevLayoutRef.current = { keys: currentKeys, tops }
    if (
      !prev ||
      prev.keys.length !== currentKeys.length ||
      !currentKeys.every((key) => prev.tops.has(key))
    ) {
      return
    }

    for (const key of currentKeys) {
      const el = rowElsRef.current.get(key)
      const from = prev.tops.get(key)
      const to = tops.get(key)
      if (!el || from === undefined || to === undefined) continue
      const delta = from - to
      if (Math.abs(delta) < 1) continue
      const animation = el.animate(
        [
          { transform: `translateY(${delta}px)` },
          { transform: 'translateY(0px)' }
        ],
        { duration: FLIP_MS, easing: EASE, fill: 'both' }
      )
      rowAnimationsRef.current.set(key, { kind: 'flip', animation })
      animation.onfinish = () => {
        if (rowAnimationsRef.current.get(key)?.animation !== animation) return
        animation.cancel()
        rowAnimationsRef.current.delete(key)
      }
    }
  }, [entries, reducedMotion])

  return (
    <div ref={containerRef} className={cn('flex flex-col', className)}>
      {entries.map((entry) => (
        <div
          key={entry.key}
          ref={(node) => {
            if (node) rowElsRef.current.set(entry.key, node)
            else rowElsRef.current.delete(entry.key)
          }}
          data-mobile-animated-row={entry.exiting ? 'exiting' : undefined}
          aria-hidden={entry.exiting || undefined}
          className={cn(
            'overflow-hidden pb-0.5',
            entry.exiting && 'pointer-events-none'
          )}
        >
          {renderItem(entry.item, { exiting: entry.exiting })}
        </div>
      ))}
      {entries.length === 0 ? empty : null}
    </div>
  )
}
