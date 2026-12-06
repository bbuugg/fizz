/**
 * 代码字号偏好：**diff 面板与 Monaco 共用一份**，Ctrl/Cmd + 滚轮调整。
 *
 * 为什么单独成模块：
 * - `FileDiffView` 里要能测的部分（夹范围、滚一格加减多少、脏数据兜底）是纯函数，
 *   抽出来不拖 React 就能单测；
 * - 与 `ui-scale.ts` 同一口径：存的是**当前根字号下的 px**，缺省值过一遍 `scalePx()`
 *   （手机端根字号被抬到 18px，diff 的 px 字号不吃 rem，不换算就成了「界面长大了、代码没长」）。
 *
 * 存的是「用户自己调出来的值」，与终端字号（`fizz.web.terminalFontSize`）同一套做法：
 * `localStorage` 里有什么就用什么，只有没存过才用缺省值。
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { scalePx } from './ui-scale'

/**
 * 缺省代码字号（「16px 根字号下」的字面值）。
 *
 * Monaco 与 diff 共用这一个值：原先 diff 是 `text-xs`（12px）、Monaco 是 13px，
 * 同一块代码在标签页里换个视图就变大小。15 是用户实际读下来最舒服的一档
 * （12 / 13 偏小，16 偏大）。
 */
export const CODE_FONT_SIZE_DEFAULT = 13
export const CODE_FONT_SIZE_MIN = 9
export const CODE_FONT_SIZE_MAX = 28

const STORAGE_KEY = 'fizz.web.codeFontSize'

/** 夹到 [MIN, MAX]；脏值（NaN / Infinity）回缺省，别让一行 `NaNpx` 把整块 diff 变成空白 */
export function clampCodeFontSize(size: number): number {
  if (!Number.isFinite(size)) return CODE_FONT_SIZE_DEFAULT
  return Math.min(CODE_FONT_SIZE_MAX, Math.max(CODE_FONT_SIZE_MIN, Math.round(size)))
}

/** 滚一格的步长：向上（`deltaY < 0`）加大，向下减小 —— 与终端、编辑器的习惯一致 */
export function stepCodeFontSize(current: number, deltaY: number): number {
  return clampCodeFontSize(clampCodeFontSize(current) + (deltaY < 0 ? 1 : -1))
}

/** `localStorage` 里的原文 → 字号；没存过 / 空串 / 不是数字 → `fallback`，越界则夹回来 */
export function parseCodeFontSize(raw: string | null, fallback: number): number {
  if (raw === null || raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? clampCodeFontSize(value) : fallback
}

/** 缺省字号按**当前根字号**换算（桌面 16 → 手机 18） */
export function defaultCodeFontSize(): number {
  return clampCodeFontSize(scalePx(CODE_FONT_SIZE_DEFAULT))
}

export function loadCodeFontSize(): number {
  if (typeof localStorage === 'undefined') return defaultCodeFontSize()
  try {
    return parseCodeFontSize(localStorage.getItem(STORAGE_KEY), defaultCodeFontSize())
  } catch {
    // 隐私模式 / 存储被禁用时读会抛
    return defaultCodeFontSize()
  }
}

export function saveCodeFontSize(size: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(clampCodeFontSize(size)))
  } catch {
    // 写不进去就只在本次会话里生效
  }
}

const listeners = new Set<(size: number) => void>()

/**
 * 订阅「代码字号变了」。
 *
 * 一份偏好、两个渲染面（diff 的 inline style、Monaco 的 `fontSize` 选项）：在 diff 里滚了
 * 滚轮之后，**已经打开的文件标签**也要当场跟上，否则用户看到的是「同一个偏好、两种字号」。
 */
export function subscribeCodeFontSize(listener: (size: number) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function publishCodeFontSize(size: number): void {
  for (const listener of listeners) listener(size)
}

export interface CodeFontZoom {
  fontSize: number
  /** 挂在**整块代码区**的根节点上：悬停在顶栏上滚轮也照样缩放 */
  containerRef: RefObject<HTMLDivElement | null>
}

/**
 * Ctrl/Cmd + 滚轮缩放代码字号（普通滚轮不受影响，照常滚动）。
 *
 * 监听必须走 **capture + passive: false**：
 * - capture：滚轮事件先经过外层容器，滚动子层（这里就是它自己）不会先把事件用掉；
 * - passive: false：只有非 passive 才能 `preventDefault()` 掉 Chromium 的**页面缩放**
 *   （Ctrl+滚轮默认行为），否则整页跟着一起放大。
 */
export function useCodeFontZoom(enabled: boolean): CodeFontZoom {
  const [fontSize, setFontSize] = useState<number>(() => loadCodeFontSize())
  const sizeRef = useRef(fontSize)
  sizeRef.current = fontSize
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!enabled || !el) return
    const onWheel = (event: WheelEvent): void => {
      if (!(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      event.stopPropagation()
      const next = stepCodeFontSize(sizeRef.current, event.deltaY)
      if (next === sizeRef.current) return
      sizeRef.current = next
      setFontSize(next)
      saveCodeFontSize(next)
      publishCodeFontSize(next)
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => el.removeEventListener('wheel', onWheel, { capture: true })
  }, [enabled])

  // 别的代码区（同一个 diff 的第二份视图、另一个标签）改了字号，这里也跟着改
  useEffect(() => subscribeCodeFontSize(setFontSize), [])

  return { fontSize, containerRef }
}
