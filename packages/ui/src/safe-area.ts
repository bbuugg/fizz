/**
 * 系统栏与桌面拖拽标题栏 → Base UI 浮层的碰撞边界。
 * 手机读取宿主注入的 --safe-area-inset-*（WebView 的 env() 不含系统栏）；
 * 桌面读取 --chrome-top，避免浮层进入系统级 caption 命中区，抬 z-index 无效。
 * 网页 --chrome-top 为 0，无安全区时不改变组件库的默认行为。
 *
 * ⚠️ 测量结果**必须缓存**：各浮层包装组件（`ContextMenuContent` / `PopoverContent` /
 * `SelectContent` / `DropdownMenuContent` …）是在**函数体里**调用 `resolveCollisionPadding`
 * 的，即使浮层没打开、只要父组件重渲染就会执行（侧栏每行会话都挂着一份 ContextMenuContent，
 * 文件树每一行也是）。桌面端 `--chrome-top` 是 `calc(...)`，会走下面的测量节点路径 ——
 * 不缓存的话每次重渲染都要为每个浮层插一个探针节点并 `getComputedStyle` 强制同步布局，
 * 整个界面交互都会明显卡顿。只测一次，窗口尺寸 / 方向变化时失效重测。
 */
type Side = 'top' | 'right' | 'bottom' | 'left'

const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left']

let cache: { window: unknown; root: unknown; value: Record<Side, number> } | null = null
let watchedWindow: unknown = null

/** 视口尺寸 / 方向变化后让缓存失效（`--chrome-top` 里有媒体查询断点与 rem） */
function watchResize(win: Window): void {
  if (watchedWindow === win || typeof win.addEventListener !== 'function') return
  watchedWindow = win
  const invalidate = (): void => {
    cache = null
  }
  win.addEventListener('resize', invalidate, { passive: true })
  win.addEventListener('orientationchange', invalidate, { passive: true })
}

function readInset(style: CSSStyleDeclaration, property: string): number {
  const raw = style.getPropertyValue(property).trim()
  if (!raw) return 0
  // 自定义属性的 computed value 仍可能是 calc/rem，不能直接 parseFloat。
  if (/^(?:\d+(?:\.\d+)?|\.\d+)(?:px)?$/.test(raw)) return Number.parseFloat(raw)
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;contain:strict;width:0;height:var(${property},0px);padding:0;border:0;`
  document.documentElement.appendChild(probe)
  try {
    const value = Number.parseFloat(window.getComputedStyle(probe).height)
    return Number.isFinite(value) && value > 0 ? value : 0
  } finally {
    probe.remove()
  }
}

/** 当前页面系统栏与顶部 chrome 的安全区（px），重叠区域取大值而非相加 */
export function safeAreaInsets(): Record<Side, number> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { top: 0, right: 0, bottom: 0, left: 0 }
  }
  const root = document.documentElement
  if (cache && cache.window === window && cache.root === root) return cache.value
  const style = window.getComputedStyle(root)
  const value = {
    top: Math.max(readInset(style, '--safe-area-inset-top'), readInset(style, '--chrome-top')),
    right: readInset(style, '--safe-area-inset-right'),
    bottom: readInset(style, '--safe-area-inset-bottom'),
    left: readInset(style, '--safe-area-inset-left')
  }
  cache = { window, root, value }
  watchResize(window)
  return value
}

/**
 * 合并调用方给的 `collisionPadding` 与系统栏安全区，**取每边较大者**：
 * 调用方的值表达「离边缘至少留这么多」，安全区表达「别进系统栏」，两者都得满足。
 *
 * 返回 `undefined` 表示两边都没要求 → 不传，让 Base UI 用默认值。
 */
export function resolveCollisionPadding(
  padding?: number | Partial<Record<Side, number>>
): Record<Side, number> | undefined {
  const safe = safeAreaInsets()
  const hasSafe = SIDES.some((side) => safe[side] > 0)
  if (padding === undefined) return hasSafe ? safe : undefined
  const merged = {} as Record<Side, number>
  for (const side of SIDES) {
    const own = typeof padding === 'number' ? padding : (padding[side] ?? 0)
    merged[side] = Math.max(own, safe[side])
  }
  return merged
}

/** Select 的选中项对齐使用独立定位，会绕过 collisionPadding；有边界时必须关闭。 */
export function resolveSelectAlignment(
  requested: boolean,
  padding: ReturnType<typeof resolveCollisionPadding>
): boolean {
  return requested && !SIDES.some((side) => (padding?.[side] ?? 0) > 0)
}
