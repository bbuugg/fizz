"use client";

/**
 * 液态拉出菜单（Liquid Pull-out Menu）：一颗圆形入口，鼠标指向（或点击 / 键盘）时
 * 从按钮里「拉」出一滴液态水滴，展开成一张带 3D 透视翻出的菜单卡片。
 *
 * 动画移植自仓库根目录的 `demo.js`（GenieMenu）：
 * - 打开 470ms / 关闭 175ms 的非对称缓动曲线（`openProgressFromU` / `closeProgressFromU`），
 *   中途反向时用 `invertCurve` 反解当前进度，动画不跳帧；
 * - 进度 0..0.36：SVG 圆形按钮 + goo 滤镜（高斯模糊 + 颜色矩阵阈值）拉出一滴圆角梯形水滴；
 * - 进度 0.22..1：菜单卡片从 Z 轴后方翻出（rotateX 48° → 0、translateZ 弧线、缩放 +
 *   底部缓冲回弹 + 跟随景深的投影），内容在翻出过程中由模糊变清晰；
 * - 悬停 / 键盘焦点在一行上时，一枚底色药丸用 210ms 缓动滑过去（不是每行自己跳变）；
 * - `prefers-reduced-motion: reduce` 下跳过全部逐帧动画，直接落定。
 *
 * 与 demo 的差异：
 * - 颜色全部走设计令牌（`--popover` / `--border` / `--accent` / `--muted-foreground`），
 *   亮暗主题与换肤都跟着走；
 * - **液态 SVG 与卡片都 portal 到 `document.body`、按触发器实测坐标 fixed 定位**
 *   （`z-[210]`，压在侧栏 / 分栏之上，也不会被任何 `overflow-hidden` 的面板裁掉）；
 * - 尺寸按触发器直径（默认 28px，与标签条箭头一致）等比缩放 SVG；卡片紧凑（224px 宽、
 *   32px 行高），不再照搬 demo 的大尺寸；
 * - 多级菜单：带 `children` 的项点击 / 右方向键钻入下一级，卡片顶部出现「返回 + 父级标题」
 *   的一行；Esc / 左方向键逐级返回，根级 Esc 收起（与 Git 分支选择器同一套心智）；
 * - 菜单项由调用方传入（`PullOutMenuItem[]`），支持分组标签、分隔线、禁用项、右侧状态；
 * - 卡片边缘带**跟随指针的流光**（与下拉菜单 / 弹层同一套 `LiquidGlassEdgeLight`）：
 *   只在光标附近亮一圈边框，不额外改卡片底色；
 * - 菜单可能很长：卡片有最大高度，内部滚动，悬停药丸按实际行位置定位。
 *
 * ## 什么时候开 / 关
 *
 * - 鼠标指向触发器（`pointerType === 'mouse'`）就展开；移出触发器 / 菜单 160ms 后收起
 *   （留出跨过按钮与卡片之间空隙的时间）；键盘焦点还在卡片里时不会因移开鼠标而收起；
 * - 点击触发器切换（触屏没有 hover，只能点）；键盘 Enter / 空格 / 方向键同样能开；
 * - 点叶子菜单项：先收起再执行回调；点带 `children` 的项：钻入下一级；
 * - 点外面、Esc、焦点移出都收起；卡片在动画进度 > 0.78 之前是 `inert` 的（不能 Tab 进去 /
 *   点不到），收起后恢复。
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Ellipsis, X } from 'lucide-react'
import { cn } from 'cn'
import { LiquidGlassEdgeLight, useLiquidGlassLens } from './liquid-glass'

/** 可点击的一行；带 `children` 时是一级子菜单的入口 */
export interface PullOutMenuAction {
  kind?: 'item'
  id: string
  label: string
  icon?: ReactNode
  /** 右侧状态（勾选 / 数量徽标…） */
  trailing?: ReactNode
  /** 悬停提示（长文案 / 说明） */
  hint?: string
  /** 危险操作（结束连接 / 删除等）：文字与图标用红色 */
  danger?: boolean
  disabled?: boolean
  /** 子菜单：点进去 / 右方向键展开，返回键或左方向键回到上一级 */
  children?: PullOutMenuItem[]
  onSelect?: () => void
}

/** 分隔线 */
export interface PullOutMenuSeparator {
  kind: 'separator'
  id: string
}

/** 不可点击的分组小标题 */
export interface PullOutMenuLabel {
  kind: 'label'
  id: string
  label: string
}

export type PullOutMenuItem = PullOutMenuAction | PullOutMenuSeparator | PullOutMenuLabel

export interface PullOutMenuProps {
  items: PullOutMenuItem[]
  /** 触发器的无障碍名称（也作为菜单默认名称） */
  label: string
  /** 菜单的无障碍名称（缺省同 `label`） */
  menuLabel?: string
  /** 子级左上角返回按钮的无障碍名称 */
  backLabel?: string
  /** 触发器直径（px），默认 28（与标签条按钮一致） */
  size?: number
  className?: string
  /** 触发器额外样式（颜色等） */
  triggerClassName?: string
  onOpenChange?: (open: boolean) => void
}

const OPEN_DURATION = 470
const CLOSE_DURATION = 175
/** SVG 里圆形按钮的圆心（viewBox 坐标系，与 demo 一致） */
const BTN_CX = 286
const BTN_CY = 24
/** demo 的按钮直径：SVG 按 size / 48 等比缩放 */
const BASE_BTN_SIZE = 48
/** 卡片尺寸：紧凑版（demo 的 256 宽 / 38 行高在面板菜单里太占地方） */
const CARD_WIDTH = 224
const CARD_MAX_HEIGHT = 320
/** 卡片与触发器的间距 / 离视口边缘的最小留白 */
const CARD_GAP = 8
const VIEWPORT_MARGIN = 8
const HOVER_CLOSE_DELAY = 160
const PILL_TRANSITION =
  'transform 210ms cubic-bezier(0.22, 1, 0.36, 1), height 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease'

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function easeOutCubic(t: number): number {
  const u = clamp(t, 0, 1)
  return 1 - Math.pow(1 - u, 3)
}

function easeOutQuart(t: number): number {
  const u = clamp(t, 0, 1)
  return 1 - Math.pow(1 - u, 4)
}

function easeInOutCubic(t: number): number {
  const u = clamp(t, 0, 1)
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
}

/** 精确的三次贝塞尔求值（与 demo 的 cubicBezier 一致） */
function cubicBezier(x1: number, y1: number, x2: number, y2: number, t: number): number {
  const u = clamp(t, 0, 1)
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by

  let x = u
  for (let i = 0; i < 6; i++) {
    const fx = ((ax * x + bx) * x + cx) * x - u
    const dfx = (3 * ax * x + 2 * bx) * x + cx
    if (Math.abs(dfx) < 1e-6) break
    x -= fx / dfx
  }
  x = clamp(x, 0, 1)
  return ((ay * x + by) * x + cy) * x
}

/** 打开速度曲线：先黏稠拉出、再快速甩出、最后长尾减速落定 */
function openProgressFromU(u: number): number {
  return cubicBezier(0.28, 0.04, 0.14, 1.0, u)
}

/** 关闭速度曲线：立刻利落地吸回圆形按钮 */
function closeProgressFromU(u: number): number {
  return 1 - cubicBezier(0.42, 0.0, 0.22, 1.0, u)
}

/** 单调曲线反解：中途反向时从当前进度接着走 */
function invertCurve(fn: (u: number) => number, targetP: number, decreasing: boolean): number {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) * 0.5
    const val = fn(mid)
    if (decreasing ? val > targetP : val < targetP) lo = mid
    else hi = mid
  }
  return (lo + hi) * 0.5
}

/** 圆角梯形路径：SVG 液态水滴那一阶段（p ∈ 0..0.34）的轮廓 */
function buildRoundedTrapezoidPath(
  tlx: number,
  trx: number,
  ty: number,
  blx: number,
  brx: number,
  by: number,
  r: number
): string {
  const topW = trx - tlx
  const botW = brx - blx
  const h = by - ty
  if (topW <= 1 || botW <= 1 || h <= 1) return ''

  const maxR = Math.min(r, topW * 0.48, botW * 0.48, h * 0.48)
  const leftDx = blx - tlx
  const leftLen = Math.hypot(leftDx, h)
  const rightDx = brx - trx
  const rightLen = Math.hypot(rightDx, h)

  const lux = leftDx / leftLen
  const luy = h / leftLen
  const rux = rightDx / rightLen
  const ruy = h / rightLen

  return [
    `M ${(tlx + maxR).toFixed(2)} ${ty.toFixed(2)}`,
    `L ${(trx - maxR).toFixed(2)} ${ty.toFixed(2)}`,
    `Q ${trx.toFixed(2)} ${ty.toFixed(2)} ${(trx + rux * maxR).toFixed(2)} ${(ty + ruy * maxR).toFixed(2)}`,
    `L ${(brx - rux * maxR).toFixed(2)} ${(by - ruy * maxR).toFixed(2)}`,
    `Q ${brx.toFixed(2)} ${by.toFixed(2)} ${(brx - maxR).toFixed(2)} ${by.toFixed(2)}`,
    `L ${(blx + maxR).toFixed(2)} ${by.toFixed(2)}`,
    `Q ${blx.toFixed(2)} ${by.toFixed(2)} ${(blx - lux * maxR).toFixed(2)} ${(by - luy * maxR).toFixed(2)}`,
    `L ${(tlx + lux * maxR).toFixed(2)} ${(ty + luy * maxR).toFixed(2)}`,
    `Q ${tlx.toFixed(2)} ${ty.toFixed(2)} ${(tlx + maxR).toFixed(2)} ${ty.toFixed(2)}`,
    'Z'
  ].join(' ')
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function isAction(item: PullOutMenuItem): item is PullOutMenuAction {
  return item.kind !== 'separator' && item.kind !== 'label'
}

/** 按 id 路径从当前 items 推导每一级；路径里失效的 id（项被移除）自动截断 */
function resolveLevels(
  items: PullOutMenuItem[],
  path: string[]
): { levels: PullOutMenuItem[][]; path: string[] } {
  const levels: PullOutMenuItem[][] = [items]
  const resolved: string[] = []
  let current = items
  for (const id of path) {
    const parent = current.find((item): item is PullOutMenuAction => isAction(item) && item.id === id)
    if (!parent?.children?.length) break
    resolved.push(id)
    current = parent.children
    levels.push(current)
  }
  return { levels, path: resolved }
}

interface MenuPosition {
  left: number
  top: number
  maxHeight: number
  /** 触发器中心（液态 SVG 的缩放锚点） */
  originX: number
  originY: number
}

const INITIAL_POSITION: MenuPosition = {
  left: -9999,
  top: -9999,
  maxHeight: CARD_MAX_HEIGHT,
  originX: 0,
  originY: 0
}

export function PullOutMenu({
  items,
  label,
  menuLabel,
  backLabel = 'Back',
  size = 28,
  className,
  triggerClassName,
  onOpenChange
}: PullOutMenuProps) {
  const rawId = useId()
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '')
  const gooId = `pullout-goo-${uid}`
  const menuId = `pullout-menu-${uid}`

  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const pillRef = useRef<HTMLDivElement | null>(null)
  const backRef = useRef<HTMLButtonElement | null>(null)
  const dotsRef = useRef<HTMLSpanElement | null>(null)
  const closeIconRef = useRef<HTMLSpanElement | null>(null)

  const gooBlurRef = useRef<SVGFEGaussianBlurElement | null>(null)
  const surfaceDropletRef = useRef<SVGPathElement | null>(null)
  const surfaceGooGroupRef = useRef<SVGGElement | null>(null)

  /** 动画状态机（全部走 ref，逐帧不触发 React 渲染） */
  const openRef = useRef(false)
  const progressRef = useRef(0)
  const animURef = useRef(0)
  const dirRef = useRef<-1 | 1>(-1)
  const rafRef = useRef<number | null>(null)
  const lastTimeRef = useRef(0)
  const focusOnOpenRef = useRef<number | null>(null)
  const cardHeightRef = useRef(218)
  const closeTimerRef = useRef<number | null>(null)
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange
  /** 只用于 `aria-expanded` / `data-state`：开合各触发一次渲染，逐帧动画不碰 React */
  const [open, setOpenState] = useState(false)
  /**
   * 液态 SVG 只在展开 / 收起动画期间 portal 到 body（`z-[209]`，不被面板裁切）。
   *
   * ⚠️ 关闭态**不要**把这颗 390×400 的 SVG 留在入口内部：`-webkit-app-region` 在
   * Chromium 里是**继承属性**，入口标了 `app-no-drag`，SVG 的大画布（向触发器左侧
   * 多出 300 多 px）会把标题栏那大片空白也划成 `no-drag` —— 窗口就拖不动了。
   * 关闭态的外观由触发器自己的圆形底色负责，没有多余占位。
   */
  const [visualActive, setVisualActive] = useState(false)
  /** 多级菜单当前路径（各层父项的 id）；收起时保留、下次打开归零，关闭动画不闪回根级 */
  const [path, setPath] = useState<string[]>([])
  const [position, setPosition] = useState<MenuPosition>(INITIAL_POSITION)

  const { levels, path: resolvedPath } = useMemo(() => resolveLevels(items, path), [items, path])
  const activeItems = levels[levels.length - 1]
  const levelIndex = levels.length - 1
  const levelKey = resolvedPath.length > 0 ? resolvedPath.join('\u0000') : 'root'
  const parentItem =
    levelIndex > 0
      ? levels[levelIndex - 1].find(
          (item): item is PullOutMenuAction => isAction(item) && item.id === resolvedPath[levelIndex - 1]
        )
      : undefined
  const levelTitle = parentItem?.label ?? ''

  const resolvedPathRef = useRef<string[]>(resolvedPath)
  resolvedPathRef.current = resolvedPath
  const activeItemsRef = useRef<PullOutMenuItem[]>(activeItems)
  activeItemsRef.current = activeItems
  /** 从子级返回时要把焦点还给那一项 */
  const returnFocusIdRef = useRef<string | null>(null)
  const previousLevelRef = useRef<string | null>(null)

  const isInside = useCallback((node: Node | null): boolean => {
    if (!node) return false
    return Boolean(rootRef.current?.contains(node) || stageRef.current?.contains(node))
  }, [])

  /** 按触发器实测坐标定位：卡片右对齐触发器、向下展开并夹在视口内 */
  const updatePosition = useCallback((): void => {
    const trigger = triggerRef.current
    if (!trigger || typeof window === 'undefined') return
    const rect = trigger.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const maxLeft = Math.max(VIEWPORT_MARGIN, vw - CARD_WIDTH - VIEWPORT_MARGIN)
    const left = clamp(rect.right - CARD_WIDTH, VIEWPORT_MARGIN, maxLeft)
    const top = Math.max(VIEWPORT_MARGIN, Math.min(rect.bottom + CARD_GAP, vh - 140))
    const maxHeight = Math.max(120, Math.min(CARD_MAX_HEIGHT, vh - top - VIEWPORT_MARGIN))
    const originX = rect.left + rect.width / 2
    const originY = rect.top + rect.height / 2
    setPosition((prev) =>
      Math.abs(prev.left - left) < 0.5 &&
      Math.abs(prev.top - top) < 0.5 &&
      prev.maxHeight === maxHeight &&
      Math.abs(prev.originX - originX) < 0.5 &&
      Math.abs(prev.originY - originY) < 0.5
        ? prev
        : { left, top, maxHeight, originX, originY }
    )
  }, [])

  const getMenuButtons = useCallback((): HTMLButtonElement[] => {
    const card = cardRef.current
    if (!card) return []
    return Array.from(card.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])'))
  }, [])

  const focusItem = useCallback(
    (index: number): void => {
      const buttons = getMenuButtons()
      if (!buttons.length) return
      const target = buttons[clamp(index, 0, buttons.length - 1)]
      buttons.forEach((button) => {
        button.tabIndex = button === target ? 0 : -1
      })
      target.focus({ preventScroll: true })
    },
    [getMenuButtons]
  )

  const hidePill = useCallback((): void => {
    const pill = pillRef.current
    if (pill) pill.style.opacity = '0'
  }, [])

  const showPill = useCallback((button: HTMLButtonElement): void => {
    const pill = pillRef.current
    if (!pill) return
    pill.style.transform = `translate3d(0, ${button.offsetTop}px, 0)`
    pill.style.height = `${button.offsetHeight}px`
    pill.style.opacity = '1'
  }, [])

  /** 把进度 p（0..1）与方向落到 DOM 上（与 demo 的 render 逐段对应） */
  const render = useCallback(
    (p: number, dir: number): void => {
      const card = cardRef.current
      const content = contentRef.current
      if (!card || !content) return
      const cp = clamp(p, 0, 1)
      const interactive = cp > 0.78 && openRef.current
      card.inert = !interactive
      card.setAttribute('aria-hidden', String(!interactive))
      card.dataset.progress = cp.toFixed(4)
      card.dataset.state = cp === 0 ? 'closed' : cp === 1 ? 'open' : dir > 0 ? 'opening' : 'closing'
      card.style.pointerEvents = interactive ? 'auto' : 'none'
      if (interactive && focusOnOpenRef.current !== null) {
        const index = focusOnOpenRef.current
        focusOnOpenRef.current = null
        focusItem(index)
      }

      // 1. 触发器图标交叉淡入淡出（… ↔ ×）
      const dots = dotsRef.current
      if (dots) {
        const dotsOut = smoothstep(0.0, 0.22, cp)
        dots.style.opacity = (1 - dotsOut).toFixed(3)
        dots.style.transform = `scale(${lerp(1, 0.55, dotsOut).toFixed(3)})`
        dots.style.filter = dotsOut > 0.02 ? `blur(${(dotsOut * 2.4).toFixed(2)}px)` : 'none'
      }
      const closeIcon = closeIconRef.current
      if (closeIcon) {
        const closeIn = smoothstep(0.08, 0.34, cp)
        const closeRot = lerp(-45, 0, easeOutCubic(closeIn))
        closeIcon.style.opacity = closeIn.toFixed(3)
        closeIcon.style.transform = `rotate(${closeRot.toFixed(2)}deg) scale(${lerp(0.65, 1, closeIn).toFixed(3)})`
        closeIcon.style.filter = closeIn < 0.98 ? `blur(${((1 - closeIn) * 2.2).toFixed(2)}px)` : 'none'
      }

      // 2. SVG 液态水滴阶段（p ∈ 0.004 .. 0.36）：只有一层表面，不画阴影 / 描边
      const surfaceDroplet = surfaceDropletRef.current
      const gooBlur = gooBlurRef.current
      const surfaceGroup = surfaceGooGroupRef.current
      if (cp <= 0.004 || cp >= 0.36) {
        surfaceDroplet?.setAttribute('d', '')
        surfaceGroup?.removeAttribute('filter')
      } else {
        const dp = clamp(cp / 0.34, 0, 1)
        const pull = easeInOutCubic(dp)

        const ty = lerp(BTN_CY - 2, 64, smoothstep(0.18, 1.0, dp))
        const by = lerp(BTN_CY + 14, 134, pull)
        const trx = lerp(BTN_CX + 13, 304, pull)
        const brx = lerp(BTN_CX + 15, 306, pull)
        const tlx = lerp(BTN_CX - 13, 250, smoothstep(0.15, 1.0, dp))
        const blx = lerp(BTN_CX - 15, 236, pull)
        const dr = lerp(15, 22, pull)

        surfaceDroplet?.setAttribute('d', buildRoundedTrapezoidPath(tlx, trx, ty, blx, brx, by, dr))

        // 黏稠的脖子在水滴贴近按钮时最粗（dp≈0.35），到 dp≈0.85 断干净
        const gooEnv = dp < 0.88 ? Math.sin(clamp(dp / 0.88, 0, 1) * Math.PI) : 0
        const blurStd = gooEnv * 7.8
        if (blurStd > 0.2 && surfaceGroup) {
          gooBlur?.setAttribute('stdDeviation', blurStd.toFixed(2))
          surfaceGroup.setAttribute('filter', `url(#${gooId})`)
        } else {
          surfaceGroup?.removeAttribute('filter')
        }

        surfaceDroplet?.setAttribute('opacity', (1 - smoothstep(0.25, 0.35, cp)).toFixed(3))
      }

      // 3. 菜单卡片的 3D 翻出（p ∈ 0.22 .. 1）
      if (cp <= 0.2) {
        card.style.opacity = '0'
        card.style.transform = 'translate3d(10px, -145px, -110px) rotateX(48deg) scale(0.24, 0.32)'
        content.style.opacity = '0'
        content.style.filter = 'none'
        return
      }

      const k = clamp((cp - 0.22) / 0.78, 0, 1)
      const cardOpacity = smoothstep(0.22, 0.31, cp)

      const sx = lerp(0.26, 1.0, easeOutQuart(k))
      const sy = lerp(0.32, 1.0, easeOutCubic(k))

      const tiltDecay = 1 - Math.pow(smoothstep(0.05, 0.96, k), 0.92)
      const rotX = 48 * tiltDecay

      const zArc = lerp(-95, 0, easeOutCubic(k)) + 16 * Math.sin(clamp(k, 0, 1) * Math.PI) * smoothstep(0.2, 0.7, k)

      // 起点贴着水滴末端（按卡片实际高度换算，菜单行数变化时也落在同一处）
      const cardH = cardHeightRef.current
      const startY = -(cardH * 0.68 + 6)
      const baseY = lerp(startY, 0, easeOutQuart(k))
      const bottomCushion = 4.5 * Math.sin(clamp((k - 0.25) / 0.75, 0, 1) * Math.PI) * (1 - k * 0.35)
      const ty = baseY + bottomCushion

      const tx = lerp(6, 0, easeOutCubic(k))

      const floatBoost = Math.sin(clamp(k, 0, 1) * Math.PI)
      const shadowY = lerp(12, 18, k) + floatBoost * 10
      const shadowBlur = lerp(24, 42, k) + floatBoost * 16
      const shadowAlpha = (lerp(0.06, 0.085, k) + floatBoost * 0.025).toFixed(3)

      const dynRadius = lerp(24, 16, smoothstep(0.0, 0.6, k))

      card.style.opacity = cardOpacity.toFixed(3)
      card.style.borderRadius = `${dynRadius.toFixed(1)}px`
      card.style.transform =
        `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, ${zArc.toFixed(2)}px) ` +
        `rotateX(${rotX.toFixed(2)}deg) rotateY(0deg) ` +
        `scale3d(${sx.toFixed(4)}, ${sy.toFixed(4)}, 1)`
      card.style.boxShadow =
        `0 ${shadowY.toFixed(1)}px ${shadowBlur.toFixed(1)}px rgba(0, 0, 0, ${shadowAlpha}), ` +
        `0 4px 12px rgba(0, 0, 0, 0.04)`

      // 4. 内容模糊淡入（打开时随 3D 翻出逐渐清晰，关闭时迅速消失）
      const contentVis = dir < 0 ? smoothstep(0.70, 0.98, cp) : smoothstep(0.42, 0.84, cp)
      const contentBlur = (1 - contentVis) * 11
      content.style.opacity = contentVis.toFixed(3)
      content.style.filter = contentBlur > 0.08 ? `blur(${contentBlur.toFixed(2)}px)` : 'none'
    },
    [focusItem, gooId]
  )

  const finish = useCallback((): void => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    lastTimeRef.current = 0
    animURef.current = 1
    progressRef.current = openRef.current ? 1 : 0
    render(progressRef.current, dirRef.current)
    if (!openRef.current) setVisualActive(false)
  }, [render])

  const tick = useCallback(
    (now: number): void => {
      if (!lastTimeRef.current) lastTimeRef.current = now
      const rawDt = Math.min(now - lastTimeRef.current, 50)
      lastTimeRef.current = now

      const duration = dirRef.current > 0 ? OPEN_DURATION : CLOSE_DURATION
      animURef.current = clamp(animURef.current + rawDt / duration, 0, 1)

      progressRef.current =
        dirRef.current > 0 ? openProgressFromU(animURef.current) : closeProgressFromU(animURef.current)
      render(progressRef.current, dirRef.current)

      if (animURef.current >= 1) {
        progressRef.current = dirRef.current > 0 ? 1 : 0
        render(progressRef.current, dirRef.current)
        rafRef.current = null
        lastTimeRef.current = 0
        if (dirRef.current < 0) setVisualActive(false)
      } else {
        rafRef.current = requestAnimationFrame(tick)
      }
    },
    [render]
  )

  const setOpen = useCallback(
    (next: boolean): void => {
      if (openRef.current === next) return
      openRef.current = next
      dirRef.current = next ? 1 : -1
      setOpenState(next)
      onOpenChangeRef.current?.(next)
      const card = cardRef.current
      if (next) {
        // 每次打开都从根级开始；重置上一级记录，避免布局副作用抢焦点
        setVisualActive(true)
        previousLevelRef.current = null
        returnFocusIdRef.current = null
        setPath([])
        updatePosition()
        if (card) cardHeightRef.current = card.offsetHeight || 218
      } else {
        focusOnOpenRef.current = null
        returnFocusIdRef.current = null
        hidePill()
        for (const button of getMenuButtons()) button.tabIndex = -1
        if (card && document.activeElement instanceof Node && card.contains(document.activeElement)) {
          triggerRef.current?.focus({ preventScroll: true })
        }
      }
      if (prefersReducedMotion()) {
        finish()
        return
      }
      animURef.current = next
        ? invertCurve(openProgressFromU, progressRef.current, false)
        : invertCurve(closeProgressFromU, progressRef.current, true)
      if (rafRef.current === null) {
        lastTimeRef.current = 0
        rafRef.current = requestAnimationFrame(tick)
      }
    },
    [finish, getMenuButtons, hidePill, tick, updatePosition]
  )

  const cancelClose = useCallback((): void => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const scheduleClose = useCallback((): void => {
    cancelClose()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      if (isInside(document.activeElement)) return
      setOpen(false)
    }, HOVER_CLOSE_DELAY)
  }, [cancelClose, isInside, setOpen])

  // 挂载：初始化收起态、药丸过渡，清理 rAF / 定时器
  useEffect(() => {
    const pill = pillRef.current
    if (pill) pill.style.transition = prefersReducedMotion() ? 'none' : PILL_TRANSITION
    render(0, -1)
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [render])

  // 定位：挂载时量一次；窗口尺寸 / 滚动 / 所在容器尺寸变化时同步
  useLayoutEffect(() => {
    updatePosition()
    const trigger = triggerRef.current
    const host = trigger?.parentElement ?? null
    const onLayout = (): void => updatePosition()
    window.addEventListener('resize', onLayout)
    window.addEventListener('scroll', onLayout, true)
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onLayout) : null
    if (observer) {
      if (host) observer.observe(host)
      if (trigger) observer.observe(trigger)
    }
    return () => {
      window.removeEventListener('resize', onLayout)
      window.removeEventListener('scroll', onLayout, true)
      observer?.disconnect()
    }
  }, [updatePosition])

  // 切换层级：更新动画起点高度，并把焦点放到返回键 / 刚才那一项
  useLayoutEffect(() => {
    const card = cardRef.current
    if (card) cardHeightRef.current = card.offsetHeight || 218
    const previous = previousLevelRef.current
    previousLevelRef.current = levelKey
    if (!openRef.current || previous === null || previous === levelKey) return
    if (levelIndex > 0) {
      backRef.current?.focus({ preventScroll: true })
      hidePill()
      return
    }
    const returnId = returnFocusIdRef.current
    returnFocusIdRef.current = null
    if (returnId) {
      const buttons = getMenuButtons()
      const target = buttons.find((button) => button.dataset.menuItem === returnId)
      if (target) {
        focusItem(buttons.indexOf(target))
        return
      }
    }
    card?.focus({ preventScroll: true })
  }, [focusItem, getMenuButtons, hidePill, levelIndex, levelKey])

  // 点外面 / 按 Esc 收起（捕获阶段：点其他按钮也先收菜单，再让那次点击生效）
  useEffect(() => {
    const onDocPointerDown = (event: PointerEvent): void => {
      if (!openRef.current) return
      if (isInside(event.target as Node)) return
      setOpen(false)
    }
    const onDocKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !openRef.current) return
      event.preventDefault()
      event.stopPropagation()
      const card = cardRef.current
      const focusInCard =
        card !== null && document.activeElement instanceof Node && card.contains(document.activeElement)
      const current = resolvedPathRef.current
      if (current.length > 0) {
        // 子级 Esc：退回上一级，不收起整个菜单
        returnFocusIdRef.current = current[current.length - 1]
        hidePill()
        setPath(current.slice(0, -1))
        return
      }
      setOpen(false)
      if (focusInCard) triggerRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', onDocPointerDown, true)
    document.addEventListener('keydown', onDocKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      document.removeEventListener('keydown', onDocKeyDown, true)
    }
  }, [hidePill, isInside, setOpen])

  // 菜单项变化（如终端列表异步到达）时刷新卡片高度，避免动画起点漂移
  useEffect(() => {
    if (openRef.current && cardRef.current) cardHeightRef.current = cardRef.current.offsetHeight || 218
  }, [items])

  const handlePointerEnter = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.pointerType !== 'mouse') return
      cancelClose()
      setOpen(true)
    },
    [cancelClose, setOpen]
  )

  const handlePointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.pointerType !== 'mouse') return
      scheduleClose()
    },
    [scheduleClose]
  )

  const handleRootBlur = useCallback(
    (event: ReactFocusEvent<HTMLDivElement>): void => {
      const next = event.relatedTarget as Node | null
      if (next && isInside(next)) return
      window.setTimeout(() => {
        if (!openRef.current) return
        if (isInside(document.activeElement)) return
        setOpen(false)
      }, 0)
    },
    [isInside, setOpen]
  )

  const handleTriggerClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>): void => {
      event.stopPropagation()
      if (!openRef.current && event.detail === 0) focusOnOpenRef.current = 0
      setOpen(!openRef.current)
    },
    [setOpen]
  )

  const handleTriggerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const buttons = getMenuButtons()
      focusOnOpenRef.current = event.key === 'ArrowDown' ? 0 : Math.max(0, buttons.length - 1)
      if (openRef.current) {
        const index = focusOnOpenRef.current
        focusOnOpenRef.current = null
        focusItem(index)
      } else {
        setOpen(true)
      }
    },
    [focusItem, getMenuButtons, setOpen]
  )

  const handleOpenSubmenu = useCallback(
    (item: PullOutMenuAction): void => {
      if (!item.children?.length) return
      returnFocusIdRef.current = null
      hidePill()
      setPath([...resolvedPathRef.current, item.id])
    },
    [hidePill]
  )

  const handleBack = useCallback((): void => {
    const current = resolvedPathRef.current
    if (current.length === 0) return
    returnFocusIdRef.current = current[current.length - 1]
    hidePill()
    setPath(current.slice(0, -1))
  }, [hidePill])

  const handleCardKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>): void => {
      if (!openRef.current) return
      if (event.key === 'ArrowLeft' && levelIndex > 0) {
        event.preventDefault()
        event.stopPropagation()
        handleBack()
        return
      }
      if (event.key === 'ArrowRight') {
        const active = document.activeElement
        if (active instanceof HTMLButtonElement && active.dataset.menuItem) {
          const item = activeItemsRef.current.find(
            (candidate): candidate is PullOutMenuAction =>
              isAction(candidate) && candidate.id === active.dataset.menuItem
          )
          if (item?.children?.length) {
            event.preventDefault()
            event.stopPropagation()
            handleOpenSubmenu(item)
            return
          }
        }
      }
      const buttons = getMenuButtons()
      if (!buttons.length) return
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
      let next: number | undefined
      if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % buttons.length
      else if (event.key === 'ArrowUp')
        next = current < 0 ? buttons.length - 1 : (current + buttons.length - 1) % buttons.length
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = buttons.length - 1
      if (next === undefined) return
      event.preventDefault()
      focusItem(next)
    },
    [focusItem, getMenuButtons, handleBack, handleOpenSubmenu, levelIndex]
  )

  const handleListPointerLeave = useCallback((): void => {
    const list = listRef.current
    if (list && list.contains(document.activeElement)) return
    hidePill()
  }, [hidePill])

  const handleItemClick = useCallback(
    (item: PullOutMenuAction, event: ReactMouseEvent<HTMLButtonElement>): void => {
      event.stopPropagation()
      if (!openRef.current || progressRef.current <= 0.78) return
      if (item.children?.length) {
        handleOpenSubmenu(item)
        return
      }
      setOpen(false)
      item.onSelect?.()
    },
    [handleOpenSubmenu, setOpen]
  )

  const scale = size / BASE_BTN_SIZE
  /** 卡片边缘流光：指针在卡片上移动时只亮边框那一圈（与下拉菜单 / 弹层同一套） */
  const lens = useLiquidGlassLens()
  const portal = typeof document !== 'undefined'
  const liquidPortal = portal && visualActive

  const liquid = (
    <svg
      className="pointer-events-none overflow-visible"
      viewBox="-40 -40 390 400"
      aria-hidden="true"
      style={{
        position: liquidPortal ? 'fixed' : 'absolute',
        left: (liquidPortal ? position.originX : size / 2) - 326,
        top: (liquidPortal ? position.originY : size / 2) - 64,
        width: 390,
        height: 400,
        zIndex: liquidPortal ? 59 : 2,
        transformOrigin: '326px 64px',
        transform: `scale(${scale})`
      }}
    >
      <defs>
        <filter id={gooId} x="-50%" y="-50%" width="200%" height="200%" colorInterpolationFilters="sRGB">
          <feGaussianBlur ref={gooBlurRef} in="SourceGraphic" result="blur" />
          <feColorMatrix
            in="blur"
            mode="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
            result="goo"
          />
        </filter>
      </defs>

      {/*
        只画被「拉出」的那滴水：底圆由触发按钮自己的 `bg-popover` 负责。
        这颗 SVG portal 在 body（z-[209]，压在按钮之上），若连底圆一起画会把按钮里的
        「… / ×」图标盖掉 —— 所以这里不能画圆，也不画投影和描边。
      */}
      <g ref={surfaceGooGroupRef} style={{ fill: 'var(--popover)' }}>
        <path ref={surfaceDropletRef} d="" />
      </g>
    </svg>
  )

  const card = (
    /*
      3D 透视舞台：卡片从触发器下方翻出，fixed 定位在 body 上。
      展开期间舞台自己接管指针（从触发器底边一直盖到卡片底部），这样鼠标从按钮移向
      菜单的途中不会因为卡片还没到可交互进度（`inert`）而被判成「移出」收起来；
      收起时立刻交还指针，不挡下面的内容。
    */
    <div
      ref={stageRef}
      className="fixed z-[210] flex flex-col"
      style={{
        left: position.left,
        top: position.top,
        width: CARD_WIDTH,
        perspective: 620,
        perspectiveOrigin: '50% 45%',
        pointerEvents: open ? 'auto' : 'none'
      }}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <div
        ref={cardRef}
        id={menuId}
        role="menu"
        aria-label={menuLabel ?? label}
        aria-hidden="true"
        inert
        tabIndex={-1}
        data-pull-out-card=""
        className={cn(
          'relative isolate flex w-full origin-[86%_100%] flex-col overflow-hidden rounded-[16px]',
          'border border-border bg-popover p-1 text-popover-foreground opacity-0 outline-none will-change-transform',
          'pointer-events-none'
        )}
        style={{ maxHeight: position.maxHeight }}
        {...lens}
        onKeyDown={handleCardKeyDown}
      >
        <LiquidGlassEdgeLight />
        <div ref={contentRef} className="flex min-h-0 flex-1 flex-col opacity-0">
          {levelIndex > 0 ? (
            <div className="flex h-7 shrink-0 items-center gap-1 px-1 text-xs font-medium text-muted-foreground">
              <button
                ref={backRef}
                type="button"
                aria-label={backLabel}
                className="grid size-5 shrink-0 place-items-center rounded-[6px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={handleBack}
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <span className="min-w-0 flex-1 truncate">{levelTitle}</span>
            </div>
          ) : null}
          <div
            ref={listRef}
            className="no-scrollbar relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            onPointerLeave={handleListPointerLeave}
          >
            {/* 悬停 / 焦点高亮药丸：整块滑过去，不是每行自己跳底色 */}
            <div
              ref={pillRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-0 rounded-[10px] bg-accent opacity-0"
            />
            <div
              key={levelKey}
              className="flex flex-col animate-in fade-in-0 slide-in-from-right-1 duration-150"
            >
              {activeItems.map((item) => {
                if (item.kind === 'separator') {
                  return <div key={item.id} role="separator" className="mx-1 my-1 h-px shrink-0 bg-border" />
                }
                if (item.kind === 'label') {
                  return (
                    <div
                      key={item.id}
                      className="shrink-0 px-2 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground"
                    >
                      {item.label}
                    </div>
                  )
                }
                const hasChildren = Boolean(item.children && item.children.length > 0)
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    disabled={item.disabled}
                    title={item.hint}
                    data-menu-item={item.id}
                    data-submenu={hasChildren ? 'true' : undefined}
                    aria-haspopup={hasChildren ? 'menu' : undefined}
                    className={cn(
                      'relative z-[1] flex h-8 w-full shrink-0 items-center gap-2 rounded-[10px] px-2 text-left',
                      'text-sm text-popover-foreground outline-none transition-transform duration-120 active:scale-[0.985]',
                      item.danger && 'text-destructive',
                      'disabled:pointer-events-none disabled:opacity-50'
                    )}
                    onPointerEnter={(event) => {
                      if (openRef.current) showPill(event.currentTarget)
                    }}
                    onFocus={(event) => showPill(event.currentTarget)}
                    onClick={(event) => handleItemClick(item, event)}
                  >
                    {item.icon ? (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'grid size-4 shrink-0 place-items-center [&_svg]:size-3.5',
                          item.danger ? 'text-destructive' : 'text-muted-foreground'
                        )}
                      >
                        {item.icon}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.trailing ? (
                      <span className="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground [&_svg]:size-3.5">
                        {item.trailing}
                      </span>
                    ) : null}
                    {hasChildren ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" /> : null}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div
      ref={rootRef}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      data-pull-out-menu=""
      data-state={open ? 'open' : 'closed'}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onBlur={handleRootBlur}
    >
      {portal ? (liquidPortal ? createPortal(liquid, document.body) : null) : liquid}

      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        className={cn(
          'relative z-[6] grid place-items-center rounded-full bg-popover p-0 outline-none',
          'transition-transform duration-150 active:scale-[0.93]',
          'focus-visible:ring-2 focus-visible:ring-ring/50',
          'text-muted-foreground hover:text-foreground data-[state=open]:text-foreground',
          triggerClassName
        )}
        style={{ width: size, height: size }}
        data-state={open ? 'open' : 'closed'}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
      >
        <span
          ref={dotsRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 grid place-items-center will-change-transform"
        >
          <Ellipsis className="size-4" />
        </span>
        <span
          ref={closeIconRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 will-change-transform"
        >
          <X className="size-3.5" />
        </span>
      </button>

      {portal ? createPortal(card, document.body) : card}
    </div>
  )
}
