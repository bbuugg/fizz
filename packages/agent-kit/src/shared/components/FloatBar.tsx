/**
 * 可拖动、贴边吸附并可收起成舌片的横向悬浮条（终端悬浮条与浏览器录制悬浮条共用）。
 *
 * ## 贴边吸附 + 收起
 *
 * - 左端一颗拖拽把手（`GripVertical`）是**唯一**能拖动的区域：整条随手平移，松手后
 *   按条中心到四边的距离吸附到最近一条边，并**收起成贴着边的一小片**（只露一个箭头）。
 * - 收起态是一颗贴边的小舌片（左右边是竖条、上下边是横条），箭头指向容器内侧，
 *   点一下在原位展开成完整悬浮条；展开后可以继续用把手拖走。
 * - 位置、停靠边与收起态记在 `localStorage`（键由调用方给，终端 / 浏览器各一份）；
 *   首次使用按 `defaultPlacement` 落位。容器尺寸或条宽度变化时按停靠边重新贴边并夹回容器内。
 *
 * ## 交互与样式约定
 *
 * - 普通圆角浮条（`bg-card/95` + 边框 + 投影 + 磨砂），按钮是紧凑图标按钮（24px 高），
 *   文字只留在 tooltip 里。
 * - **不碰宿主焦点**：调用方传 `preventFocus` 时，按钮与把手在 `pointerdown` / `mousedown`
 *   里 `preventDefault()`；`onBeforeInteract` 在每次交互前触发（终端用它摘掉 xterm 焦点）。
 * - **触摸手势就地截断**：宿主容器可能挂着自实现的单指滚动（终端），不拦的话拖条 / 点舌片
 *   会带着宿主一起滚。React 合成事件挂在根节点挡不住容器上的原生监听，所以在测量层的
 *   节点上挂原生监听 `stopPropagation`（回调 ref，节点一挂上就绑）。
 * - **测量层必须无条件渲染**（`visible` 时）：节点自己就是量尺寸用的，先返回 null 会死锁。
 *   收起时完整条只是 `visibility: hidden` 留在 DOM 里，保证 `barSize` 一直可量。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  GripVertical
} from 'lucide-react'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

/** 展开态与容器边缘的留白 */
const EDGE = 8
/** 位移超过它才算「拖」而不是手抖 */
const DRAG_THRESHOLD = 4
/** 收起态贴边舌片的厚度（露出的宽度）与长度 */
const TAB_THICK = 18
const TAB_LONG = 44

export type FloatBarSide = 'left' | 'right' | 'top' | 'bottom'

/** 首次使用（没有记住位置）时的默认落点 */
export interface FloatBarPlacement {
  side?: FloatBarSide
  /** 沿停靠边的对齐方式；默认居中 */
  align?: 'center' | 'start' | 'end'
  /** 沿停靠边方向的额外间距（px，默认 0）；对齐到角上时避免贴得太死 */
  alignOffset?: number
  /** 默认是否收起成贴边舌片；默认 true */
  collapsed?: boolean
}

interface Point {
  x: number
  y: number
}

interface Size {
  width: number
  height: number
}

/** 悬浮条的持久化状态：展开条（贴边后）的左上角 + 停靠边 + 是否收起 */
interface BarState extends Point {
  side: FloatBarSide
  collapsed: boolean
}

function isSide(value: unknown): value is FloatBarSide {
  return value === 'left' || value === 'right' || value === 'top' || value === 'bottom'
}

/** 读记住的状态；没记过 / 坏数据返回 null（调用方按默认落点摆） */
function readState(storageKey: string, legacyKeys?: readonly string[]): BarState | null {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) {
      for (const key of legacyKeys ?? []) localStorage.removeItem(key)
      return null
    }
    const parsed = JSON.parse(raw) as Partial<BarState>
    if (
      typeof parsed.x !== 'number' ||
      typeof parsed.y !== 'number' ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y) ||
      !isSide(parsed.side)
    ) {
      return null
    }
    return {
      x: parsed.x,
      y: parsed.y,
      side: parsed.side,
      collapsed: parsed.collapsed !== false
    }
  } catch {
    return null
  }
}

function writeState(storageKey: string, state: BarState): void {
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        x: Math.round(state.x),
        y: Math.round(state.y),
        side: state.side,
        collapsed: state.collapsed
      })
    )
  } catch {
    // 存不进去也不致命：本次会话内仍然生效
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

/**
 * 把展开条按停靠边放好（沿边坐标夹回容器内）。
 * 左边 / 右边贴左右缘，上边 / 下边贴上下缘 —— 收起舌片的位置也从这份坐标推出来。
 */
function placeOnSide(state: BarState, host: Size, bar: Size): BarState {
  const maxX = Math.max(EDGE, host.width - bar.width - EDGE)
  const maxY = Math.max(EDGE, host.height - bar.height - EDGE)
  const x = clamp(state.x, EDGE, maxX)
  const y = clamp(state.y, EDGE, maxY)
  switch (state.side) {
    case 'left':
      return { ...state, x: EDGE, y }
    case 'right':
      return { ...state, x: maxX, y }
    case 'top':
      return { ...state, x, y: EDGE }
    default:
      return { ...state, x, y: maxY }
  }
}

/** 默认状态：按调用方给的停靠边与对齐方式落位 */
function defaultState(host: Size, bar: Size, placement: FloatBarPlacement): BarState {
  const side = placement.side ?? 'right'
  const collapsed = placement.collapsed ?? true
  const align = placement.align ?? 'center'
  const alignOffset = placement.alignOffset ?? 0
  const maxX = Math.max(EDGE, host.width - bar.width - EDGE)
  const maxY = Math.max(EDGE, host.height - bar.height - EDGE)
  let x = EDGE
  let y = EDGE
  if (side === 'left' || side === 'right') {
    x = side === 'left' ? EDGE : maxX
    y =
      align === 'center'
        ? host.height / 2 - bar.height / 2
        : align === 'start'
          ? EDGE + alignOffset
          : maxY - alignOffset
  } else {
    y = side === 'top' ? EDGE : maxY
    x =
      align === 'center'
        ? host.width / 2 - bar.width / 2
        : align === 'start'
          ? EDGE + alignOffset
          : maxX - alignOffset
  }
  return { x: clamp(x, EDGE, maxX), y: clamp(y, EDGE, maxY), side, collapsed }
}

/** 条中心到哪条边最近 */
function nearestSide(state: BarState, host: Size, bar: Size): FloatBarSide {
  const cx = state.x + bar.width / 2
  const cy = state.y + bar.height / 2
  const distances: Record<FloatBarSide, number> = {
    left: cx,
    right: host.width - cx,
    top: cy,
    bottom: host.height - cy
  }
  return (Object.keys(distances) as FloatBarSide[]).reduce((best, side) =>
    distances[side] < distances[best] ? side : best
  )
}

/** 收起舌片左上角：贴着停靠边，沿边位置对齐展开条的中心 */
function tabPoint(state: BarState, host: Size, bar: Size): Point {
  if (state.side === 'left' || state.side === 'right') {
    return {
      x: state.side === 'left' ? 0 : Math.max(0, host.width - TAB_THICK),
      y: clamp(
        state.y + bar.height / 2 - TAB_LONG / 2,
        0,
        Math.max(0, host.height - TAB_LONG)
      )
    }
  }
  return {
    x: clamp(state.x + bar.width / 2 - TAB_LONG / 2, 0, Math.max(0, host.width - TAB_LONG)),
    y: state.side === 'top' ? 0 : Math.max(0, host.height - TAB_THICK)
  }
}

/** 展开 / 收起的缩放锚点：贴在停靠边那一侧（收起来像缩进边里） */
function originFor(side: FloatBarSide | undefined): string {
  switch (side) {
    case 'left':
      return 'left center'
    case 'top':
      return 'center top'
    case 'bottom':
      return 'center bottom'
    default:
      return 'right center'
  }
}

const FloatBarContext = createContext<{ beforeInteract?: () => void; preventFocus: boolean }>({
  preventFocus: false
})

/** 悬浮条里的紧凑图标按钮（24px，与条高一致；tooltip 走 `IconTip`） */
export function FloatBarButton({
  label,
  active,
  disabled,
  danger,
  onClick,
  children
}: {
  label: string
  active?: boolean
  disabled?: boolean
  danger?: boolean
  onClick: () => void
  children: ReactNode
}) {
  const { beforeInteract, preventFocus } = useContext(FloatBarContext)
  return (
    <IconTip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        aria-disabled={disabled}
        onPointerDown={(e) => {
          if (preventFocus) e.preventDefault()
          beforeInteract?.()
        }}
        onMouseDown={(e) => {
          if (preventFocus) e.preventDefault()
        }}
        onClick={() => {
          if (!disabled) onClick()
        }}
        className={cn(
          'grid size-6 shrink-0 place-items-center rounded-full transition-colors [&_svg]:size-4',
          danger
            ? 'text-destructive hover:bg-destructive/10'
            : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground',
          active && 'bg-accent text-foreground',
          disabled && 'opacity-40'
        )}
      >
        {children}
      </button>
    </IconTip>
  )
}

export function FloatBar({
  label,
  storageKey,
  legacyKeys,
  defaultPlacement,
  visible = true,
  expandLabel,
  onBeforeInteract,
  preventFocus = false,
  startCollapsed = false,
  children
}: {
  /** 工具条的无障碍名称 */
  label: string
  /** localStorage 持久化键：不同宿主各用一份，互不影响 */
  storageKey: string
  /** 旧键：读到新键缺失时顺手清掉 */
  legacyKeys?: readonly string[]
  /** 首次使用时的默认落点（没有记住位置时生效） */
  defaultPlacement?: FloatBarPlacement
  /** 不显示时整条（含收起舌片）不渲染 */
  visible?: boolean
  /** 收起舌片的无障碍名称 */
  expandLabel: string
  /** 每次交互前触发（终端用它摘掉 xterm 焦点，避免移动端点条弹软键盘） */
  onBeforeInteract?: () => void
  /** 按钮 / 把手在 pointerdown / mousedown 里 preventDefault，不抢宿主焦点 */
  preventFocus?: boolean
  /**
   * 每次挂载都从收起贴边态开始（不沿用记住的展开态）；停靠边与位置仍沿用。
   * 默认 false = 沿用记住的展开 / 收起态。
   */
  startCollapsed?: boolean
  children: ReactNode
}) {
  const tr = useT()
  /** 铺满宿主的测量 / 定位层（`pointer-events-none`，只有条 / 舌片可点） */
  const hostElRef = useRef<HTMLDivElement | null>(null)
  const barElRef = useRef<HTMLDivElement | null>(null)
  const [hostSize, setHostSize] = useState<Size>({ width: 0, height: 0 })
  const [barSize, setBarSize] = useState<Size>({ width: 0, height: 0 })
  /** 位置 / 停靠边 / 收起态；null = 还没量到尺寸，先隐藏等首帧测量 */
  const [state, setState] = useState<BarState | null>(null)
  const [dragging, setDragging] = useState(false)
  /** 拖动中的位置先攒在 ref 里，每帧只提交一次（高刷屏 pointermove 能到 120+ 次/秒） */
  const pendingRef = useRef<BarState | null>(null)
  const frameRef = useRef(0)
  const dragRef = useRef<{
    id: number
    px: number
    py: number
    x: number
    y: number
    moved: boolean
  } | null>(null)
  /** 默认落点 / 旧键用 ref 拿最新值，不因为调用方每次渲染新建对象而重跑落位 effect */
  const placementRef = useRef(defaultPlacement)
  placementRef.current = defaultPlacement
  const legacyRef = useRef(legacyKeys)
  legacyRef.current = legacyKeys
  const startCollapsedRef = useRef(startCollapsed)
  startCollapsedRef.current = startCollapsed

  /**
   * 触摸手势**就地截断**（见文件头「触摸手势就地截断」）：挂在测量层上，条与舌片都是
   * 它的后代，触摸事件冒泡到这里就停住，不会到宿主容器的单指滚动监听。
   */
  const detachTouch = useRef<(() => void) | null>(null)
  const setHostNode = useCallback((el: HTMLDivElement | null) => {
    hostElRef.current = el
    detachTouch.current?.()
    detachTouch.current = null
    if (!el) return
    const stop = (e: Event): void => e.stopPropagation()
    const options = { passive: true } as const
    el.addEventListener('touchstart', stop, options)
    el.addEventListener('touchmove', stop, options)
    el.addEventListener('touchend', stop, options)
    el.addEventListener('touchcancel', stop, options)
    detachTouch.current = () => {
      el.removeEventListener('touchstart', stop)
      el.removeEventListener('touchmove', stop)
      el.removeEventListener('touchend', stop)
      el.removeEventListener('touchcancel', stop)
    }
  }, [])

  // 量容器 + 量条本身。容器尺寸会变（助手展开把终端挤窄、面板拖宽、侧栏展开），
  // 条宽度也会变（内容增删），两者任一变化都要按停靠边重新贴边并夹回容器内。
  useLayoutEffect(() => {
    if (!visible) return
    const host = hostElRef.current
    if (!host) return
    const measure = (): void => {
      const rect = host.getBoundingClientRect()
      // 还没布局（非活动标签是 `hidden`，尺寸为 0）：等 ResizeObserver 在真正显示时再量
      if (rect.width <= 0 || rect.height <= 0) return
      setHostSize((prev) =>
        prev.width === rect.width && prev.height === rect.height
          ? prev
          : { width: rect.width, height: rect.height }
      )
      const bar = barElRef.current
      if (!bar) return
      const bw = bar.offsetWidth
      const bh = bar.offsetHeight
      if (bw <= 0 || bh <= 0) return
      setBarSize((prev) => (prev.width === bw && prev.height === bh ? prev : { width: bw, height: bh }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    if (barElRef.current) observer.observe(barElRef.current)
    return () => observer.disconnect()
  }, [visible])

  // 尺寸就绪后落位：首次用记住的状态（没有就按默认落点），每次尺寸变化重新贴边
  useLayoutEffect(() => {
    if (!visible || hostSize.width <= 0 || barSize.width <= 0) return
    setState((prev) => {
      const stored = readState(storageKey, legacyRef.current)
      const initial = stored && startCollapsedRef.current ? { ...stored, collapsed: true } : stored
      const base =
        prev ?? initial ?? defaultState(hostSize, barSize, placementRef.current ?? {})
      const next = placeOnSide(base, hostSize, barSize)
      return prev &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.side === next.side &&
        prev.collapsed === next.collapsed
        ? prev
        : next
    })
  }, [visible, hostSize, barSize, storageKey])

  // 卸载时别留着一帧没提交的位置
  useEffect(() => {
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
    }
  }, [])

  // 系统要求减少动效时：吸附 / 收起 / 展开直接跳变，不播过渡
  const [reduceMotion, setReduceMotion] = useState(false)
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = (): void => setReduceMotion(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // 不把焦点给把手；调用方可用 onBeforeInteract 摘掉宿主焦点
    e.preventDefault()
    onBeforeInteract?.()
    e.currentTarget.setPointerCapture(e.pointerId)
    const start = state ?? defaultState(hostSize, barSize, placementRef.current ?? {})
    dragRef.current = {
      id: e.pointerId,
      px: e.clientX,
      py: e.clientY,
      x: start.x,
      y: start.y,
      moved: false
    }
  }

  /** 把攒下的位置在一帧里提交一次 */
  const flushPending = (): void => {
    frameRef.current = 0
    const next = pendingRef.current
    pendingRef.current = null
    if (next) setState(next)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.id !== e.pointerId) return
    const dx = e.clientX - drag.px
    const dy = e.clientY - drag.py
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return
      drag.moved = true
      setDragging(true)
    }
    const maxX = Math.max(EDGE, hostSize.width - barSize.width - EDGE)
    const maxY = Math.max(EDGE, hostSize.height - barSize.height - EDGE)
    pendingRef.current = {
      x: Math.round(clamp(drag.x + dx, EDGE, maxX)),
      y: Math.round(clamp(drag.y + dy, EDGE, maxY)),
      side: state?.side ?? 'right',
      collapsed: false
    }
    if (!frameRef.current) frameRef.current = requestAnimationFrame(flushPending)
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.id !== e.pointerId) return
    dragRef.current = null
    if (!drag.moved) return
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
    }
    pendingRef.current = null
    const maxX = Math.max(EDGE, hostSize.width - barSize.width - EDGE)
    const maxY = Math.max(EDGE, hostSize.height - barSize.height - EDGE)
    const dropped: BarState = {
      x: clamp(drag.x + (e.clientX - drag.px), EDGE, maxX),
      y: clamp(drag.y + (e.clientY - drag.py), EDGE, maxY),
      side: state?.side ?? 'right',
      collapsed: false
    }
    // 松手：吸附到最近一条边，并收起成只露箭头的贴边舌片
    const side = nearestSide(dropped, hostSize, barSize)
    const next = placeOnSide({ ...dropped, side, collapsed: true }, hostSize, barSize)
    setState(next)
    writeState(storageKey, next)
    setDragging(false)
  }

  const onPointerCancel = (): void => {
    dragRef.current = null
    pendingRef.current = null
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
    }
    setDragging(false)
  }

  /** 点收起舌片：在原停靠位展开成完整悬浮条 */
  const expand = (): void => {
    if (!state) return
    const next: BarState = { ...state, collapsed: false }
    setState(next)
    // 每次挂载都要回贴边态时，持久化层只记停靠边与位置，不记展开态
    writeState(
      storageKey,
      startCollapsedRef.current ? { ...next, collapsed: true } : next
    )
  }

  const context = useMemo(
    () => ({ beforeInteract: onBeforeInteract, preventFocus }),
    [onBeforeInteract, preventFocus]
  )

  // 不显示时整条不画
  if (!visible) return null

  const collapsed = !!state?.collapsed
  const tab =
    state && hostSize.width > 0 && barSize.width > 0 ? tabPoint(state, hostSize, barSize) : null
  const vertical = state?.side === 'left' || state?.side === 'right'
  const TabArrow =
    state?.side === 'left'
      ? ChevronRight
      : state?.side === 'right'
        ? ChevronLeft
        : state?.side === 'top'
          ? ChevronDown
          : ChevronUp
  /** 收起时整条朝停靠边再挪一小截（配合缩放 / 淡出，看起来像缩进边里） */
  const dockSide = state?.side ?? 'right'
  const collapseOffset = collapsed
    ? dockSide === 'left'
      ? { dx: -14, dy: 0 }
      : dockSide === 'right'
        ? { dx: 14, dy: 0 }
        : dockSide === 'top'
          ? { dx: 0, dy: -14 }
          : { dx: 0, dy: 14 }
    : { dx: 0, dy: 0 }
  /** 拖动中或系统要求减少动效：关掉过渡 */
  const motion = dragging || reduceMotion

  return (
    <FloatBarContext.Provider value={context}>
      <div ref={setHostNode} className="pointer-events-none absolute inset-0 z-20">
        {/*
          ⚠️ 测量层与条本身**无条件渲染**：条自己要量宽高来算贴边位置与舌片位置，
          先按 `state` 返回 null 会让 `barElRef` 永远为 null，量不出尺寸、位置也就永远不出现（死锁）。
          没落位前 / 收起时用 `visibility: hidden` 藏着（仍占测量），避免闪一下。
        */}
        <div
          ref={barElRef}
          role="toolbar"
          aria-label={label}
          aria-hidden={collapsed || !state}
          className={cn(
            'pointer-events-auto absolute top-0 left-0 flex items-center gap-0.5 rounded-full border border-border bg-card/95 px-1 py-0.5 text-foreground shadow-lg backdrop-blur-md',
            dragging && 'will-change-transform select-none'
          )}
          style={{
            transform: `translate3d(${(state?.x ?? 0) + collapseOffset.dx}px, ${(state?.y ?? 0) + collapseOffset.dy}px, 0) scale(${collapsed ? 0.72 : 1})`,
            transformOrigin: originFor(state?.side),
            opacity: state && !collapsed ? 1 : 0,
            transition: motion
              ? 'none'
              : `transform 260ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease, visibility 0s linear ${collapsed ? '260ms' : '0s'}`,
            visibility: state && !collapsed ? 'visible' : 'hidden',
            pointerEvents: state && !collapsed ? 'auto' : 'none',
            touchAction: 'none'
          }}
          onWheel={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          {/* 拖拽把手：唯一能拖动的区域 */}
          <button
            type="button"
            aria-label={tr('拖动移动工具条')}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onMouseDown={(e) => e.preventDefault()}
            className={cn(
              'grid h-6 w-5 shrink-0 cursor-grab touch-none place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground active:cursor-grabbing',
              dragging && 'cursor-grabbing text-foreground'
            )}
          >
            <GripVertical className="size-3.5" />
          </button>
          <span className="mx-0.5 h-3.5 w-px shrink-0 bg-border" aria-hidden />
          {children}
        </div>

        {/* 收起态：贴着边的舌片，只露一个指向容器内侧的箭头，点一下展开（不挂 tooltip） */}
        {state && tab && (
          <button
            type="button"
            aria-label={expandLabel}
            aria-hidden={!collapsed}
            tabIndex={collapsed ? 0 : -1}
            onPointerDown={(e) => {
              e.preventDefault()
              onBeforeInteract?.()
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={expand}
            className={cn(
              'absolute top-0 left-0 grid place-items-center border border-border bg-card/95 text-muted-foreground shadow-lg backdrop-blur-md transition-colors hover:bg-accent hover:text-foreground',
              state.side === 'left' && 'rounded-r-md border-l-0',
              state.side === 'right' && 'rounded-l-md border-r-0',
              state.side === 'top' && 'rounded-b-md border-t-0',
              state.side === 'bottom' && 'rounded-t-md border-b-0'
            )}
            style={{
              width: vertical ? TAB_THICK : TAB_LONG,
              height: vertical ? TAB_LONG : TAB_THICK,
              transform: `translate3d(${tab.x}px, ${tab.y}px, 0) scale(${collapsed ? 1 : 0.4})`,
              transformOrigin: originFor(state.side),
              opacity: collapsed ? 1 : 0,
              pointerEvents: collapsed ? 'auto' : 'none',
              transition: motion
                ? 'none'
                : `transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms ease, visibility 0s linear ${collapsed ? '0s' : '200ms'}`,
              visibility: collapsed ? 'visible' : 'hidden',
              touchAction: 'none'
            }}
          >
            <TabArrow className="size-3.5" />
          </button>
        )}
      </div>
    </FloatBarContext.Provider>
  )
}
