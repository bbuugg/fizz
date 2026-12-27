/**
 * 抽屉进出动画的 WAAPI 驱动。
 *
 * 为什么不用 Base UI 的 `data-starting-style` + CSS transition：
 * - Base UI 对「挂载即 open」的 Drawer 直接跳过 `starting` 阶段；
 * - `transitionStatus` 从 `'starting'` 清空只靠一次 `requestAnimationFrame`（内部 setState 未必在绘制前提交），
 *   在手机掉帧 / 主线程繁忙 / 键盘视口变化时会偶发地把起始样式在首次样式计算前撤掉，导致进场没动画；
 * - 抽屉叠抽屉时一次点击同时引起外层联动与内层挂载，上述窗口更容易撞上。
 *
 * WAAPI（`element.animate`）从显式首帧关键帧开始插值，不依赖起始属性活过一次样式计算，
 * 掉帧只会改变插值进度而不会整段跳过。动画同时出现在 `element.getAnimations()` 里，
 * Base UI 的 `useUnmountAfterClose` 会等退场动画 `finished` 后再卸载 Portal 并触发 `onOpenChangeComplete(false)`。
 *
 * 通过回调 ref 绑定：Portal 在 `mounted=false` 时不渲染 DOM，DOM 真正挂上的那一刻才开始启动动画。
 */
const POPUP_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const POPUP_ENTER_MS = 420
const POPUP_EXIT_BASE_MS = 380

function readTranslateY(el: HTMLElement): number {
  const transform = getComputedStyle(el).transform
  if (!transform || transform === 'none') return 0
  const matrix3d = transform.match(/^matrix3d\((.+)\)$/)
  if (matrix3d) return Number(matrix3d[1].split(',')[13]) || 0
  const matrix2d = transform.match(/^matrix\((.+)\)$/)
  if (matrix2d) return Number(matrix2d[1].split(',')[5]) || 0
  return 0
}

function readSwipeStrength(el: HTMLElement): number {
  const raw = parseFloat(getComputedStyle(el).getPropertyValue('--drawer-swipe-strength'))
  return Number.isFinite(raw) && raw > 0 ? Math.min(1, raw) : 1
}

/**
 * 绑定抽屉面板进出动画，返回解绑清理函数。
 * 可脱离 React 单测：只依赖 DOM 属性、`element.animate` 与 `MutationObserver`。
 */
export function attachPopupMotion(el: HTMLElement): () => void {
  if (typeof el.animate !== 'function') return () => {}
  let phase: 'idle' | 'enter' | 'open' | 'exit' = 'idle'
  let anim: Animation | null = null
  let disposed = false

  const cancelAnim = () => {
    if (!anim) return
    const current = anim
    anim = null
    current.cancel()
  }

  const playEnter = (fromOffscreen: boolean) => {
    const startY = fromOffscreen ? el.offsetHeight || 400 : readTranslateY(el)
    cancelAnim()
    const animation = el.animate(
      [{ transform: `translateY(${startY}px)` }, { transform: 'translateY(0px)' }],
      { duration: POPUP_ENTER_MS, easing: POPUP_EASE, fill: 'both' },
    )
    anim = animation
    phase = 'enter'
    animation.finished.then(() => {
      if (disposed || anim !== animation) return
      // 结束后释放 fill，交回 CSS 静止位（含手指滑动位移变量），不占用后续 transform 优先级。
      anim = null
      animation.cancel()
      if (phase === 'enter') phase = 'open'
    }, () => {})
  }

  const playExit = () => {
    if (phase === 'exit') return
    cancelAnim()
    const startY = readTranslateY(el)
    const targetY = el.offsetHeight || 400
    const duration = Math.max(120, Math.round(readSwipeStrength(el) * POPUP_EXIT_BASE_MS))
    const animation = el.animate(
      [{ transform: `translateY(${startY}px)` }, { transform: `translateY(${targetY}px)` }],
      { duration, easing: POPUP_EASE, fill: 'both' },
    )
    anim = animation
    phase = 'exit'
    // 不在结束时 cancel：fill 保持屏幕外终点直到 Base UI 卸载节点，避免消失前回弹一帧。
  }

  const sync = () => {
    if (disposed) return
    if (el.hasAttribute('data-ending-style') || el.hasAttribute('data-closed')) {
      playExit()
      return
    }
    if (el.hasAttribute('data-swiping')) {
      cancelAnim()
      if (phase === 'enter') phase = 'open'
      return
    }
    if (el.hasAttribute('data-open') || el.hasAttribute('data-starting-style')) {
      if (phase === 'idle' || phase === 'exit' || el.hasAttribute('data-starting-style')) {
        playEnter(phase === 'idle')
      }
    }
  }

  // 用户在进场途中触摸面板：立刻交还 transform 控制权给手势 / 滚动。
  const interruptEnter = () => {
    if (phase === 'enter') {
      cancelAnim()
      phase = 'open'
    }
  }

  sync()
  const observer = new MutationObserver(sync)
  observer.observe(el, {
    attributes: true,
    attributeFilter: ['data-open', 'data-closed', 'data-starting-style', 'data-ending-style', 'data-swiping'],
  })
  el.addEventListener('touchstart', interruptEnter, { passive: true })
  el.addEventListener('pointerdown', interruptEnter, { passive: true })

  return () => {
    disposed = true
    observer.disconnect()
    el.removeEventListener('touchstart', interruptEnter)
    el.removeEventListener('pointerdown', interruptEnter)
    cancelAnim()
  }
}

/** 绑定抽屉遮罩淡入淡出，返回解绑清理函数。 */
export function attachOverlayMotion(el: HTMLElement): () => void {
  if (typeof el.animate !== 'function') return () => {}
  let phase: 'idle' | 'open' | 'exit' = 'idle'
  let anim: Animation | null = null
  let disposed = false

  const cancelAnim = () => {
    if (!anim) return
    const current = anim
    anim = null
    current.cancel()
  }

  const playFade = (exit: boolean) => {
    if (exit && phase === 'exit') return
    cancelAnim()
    const currentOpacity = parseFloat(getComputedStyle(el).opacity)
    const from = phase === 'idle' ? (exit ? 1 : 0) : Number.isFinite(currentOpacity) ? currentOpacity : (exit ? 1 : 0)
    const animation = el.animate(
      [{ opacity: from }, { opacity: exit ? 0 : 1 }],
      { duration: exit ? 180 : 220, easing: 'ease-out', fill: 'both' },
    )
    anim = animation
    phase = exit ? 'exit' : 'open'
    animation.finished.then(() => {
      if (disposed || anim !== animation) return
      anim = null
      // 退场保持 opacity 0 直到随面板一起卸载；进场结束后交回 CSS 的不透明背景。
      if (!exit) animation.cancel()
    }, () => {})
  }

  const sync = () => {
    if (disposed) return
    if (el.hasAttribute('data-ending-style') || el.hasAttribute('data-closed')) {
      playFade(true)
      return
    }
    if (el.hasAttribute('data-open') && (phase === 'idle' || phase === 'exit')) {
      playFade(false)
    }
  }

  sync()
  const observer = new MutationObserver(sync)
  observer.observe(el, { attributes: true, attributeFilter: ['data-open', 'data-closed', 'data-ending-style'] })
  return () => {
    disposed = true
    observer.disconnect()
    cancelAnim()
  }
}
