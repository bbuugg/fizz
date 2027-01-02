/**
 * 「内容变了，高度跟着动」——给**高度由内容撑开**的浮层补一段高度动画。
 *
 * 用在：选择器面板（`picker-panel.tsx` 的 `PickerPanel`）、对话框（`dialog.tsx` 的
 * `DialogContent`）以及输入卡片（传入独立 `contentRef`）。它们都是「面板高度 = 内容高度」，一改内容就「啪」地跳一截。
 *
 * ## 为什么不能只用 CSS
 *
 * `transition: height` 对 `height: auto` 无效：两个状态的计算值都是 `auto`，
 * 浏览器认为没变化，压根不会触发过渡（`interpolate-size: allow-keywords` 也只解决
 * 「从定值过渡到 auto」，auto → auto 仍然不动）。所以只能量出来再手动过渡 —— 也就是 FLIP：
 *
 * 1. 读**旧高度**：动画在跑时取 `offsetHeight` 的**插值**（不混入入退场缩放），
 *    否则取上一轮记下的目标高度（DOM 已经更新过了，读不到旧值）；
 * 2. 清掉动画期间写下的行内 `height`（清成 `''` 而不是 `'auto'` —— 调用方可能用
 *    `h-[32rem]` 这类类名定高，清成 auto 会把定高也冲掉），量出**新高度**；
 * 3. 把高度写回旧值、强制回流，再打开 `transition` 过渡到新值；
 * 4. 结束后清空行内高度，回到样式表（`auto` / 定高都还原），窗口缩放时才不会被写死。
 *
 * 必须在**绘制前**（`useLayoutEffect`）做，否则会先闪一帧新高度再回跳。
 * 首帧不动：浮层每次打开都是新挂载，Radix 自己有 open 动画，两段一起放会打架。
 * `prefers-reduced-motion` 下直接落定，不折腾。
 *
 * **关场锁住最后可见高度，不再动画**：保存 / 关闭常和清空表单同批提交，清掉 height
 * 会让面板在淡出途中塌缩。监听 Base UI 状态属性（它自己更新时外层不一定重渲染），
 * 并取消未结束的高度过渡，让节点仍按退场动画准时卸载。重新打开 / 卸载后解除锁定。
 */
import * as React from 'react'

/** 与 Radix 的 open 动画（100ms）错开一档：那是「出现」，这是「内容变了」 */
const DEFAULT_DURATION = 160

/**
 * 宿主是不是已经进入关场。
 *
 * Base UI 关闭时给浮层挂 `data-closed`（dialog / popover / select 这一族），用
 * starting / ending style 那套（折叠面板、手风琴）挂的是 `data-ending-style`。
 */
export function isClosingHost(el: { hasAttribute(name: string): boolean }): boolean {
  return el.hasAttribute('data-closed') || el.hasAttribute('data-ending-style')
}

export function useHeightTransition<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  duration = DEFAULT_DURATION,
  /** 独立的自然高度内容层：用于编辑器等不一定让外壳重渲染的子组件。 */
  contentRef?: React.RefObject<HTMLElement | null>
): React.RefCallback<T> {
  /** 上一段动画的目标高度：没有动画在跑时它就是当前高度 */
  const lastHeight = React.useRef<number | null>(null)
  const timer = React.useRef<number | null>(null)
  const locked = React.useRef<{ overflow: string } | null>(null)
  /** 过渡期间临时裁切溢出前记下的行内 overflow，结束后原样恢复 */
  const clipped = React.useRef<string | null>(null)
  const disconnect = React.useRef<(() => void) | null>(null)

  // 每次渲染都跑：内容变没变只有量了才知道（高度是算出来的，props 上看不出来）
  const update = React.useCallback(() => {
    const el = ref.current
    if (!el) return

    // 隐藏标签页（`display: none`，ViewPanel 里切走的会话）没有布局盒：
    // `offsetHeight` 读成 0，若照常过渡会把输入卡片动画着压扁，切回来再从 0 弹开。
    // 这里只丢弃基准与过渡状态，切回可见时按当前自然高度直接落定。
    if (el.getClientRects().length === 0) {
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
      if (clipped.current !== null) {
        el.style.overflow = clipped.current
        clipped.current = null
      }
      if (locked.current) {
        el.style.overflow = locked.current.overflow
        locked.current = null
      }
      el.style.height = ''
      el.style.transition = ''
      lastHeight.current = null
      return
    }

    if (isClosingHost(el)) {
      if (locked.current) return
      const height = timer.current !== null
        ? el.offsetHeight
        : (lastHeight.current ?? el.offsetHeight)
      // 高度过渡中已临时改成 clip，锁存原始值才能在重新打开时恢复滚动。
      const overflow = clipped.current !== null ? clipped.current : el.style.overflow
      clipped.current = null
      locked.current = { overflow }
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
      // 不启动新的 CSS transition，否则 Base UI 会把高度动画也计入退场等待。
      el.style.transition = 'none'
      el.style.height = `${height}px`
      el.style.overflow = 'clip'
      return
    }

    // 退场结束前快速重开（或 keepMounted）：新一轮首帧直接用新内容，不继承旧锁。
    if (locked.current) {
      el.style.overflow = locked.current.overflow
      locked.current = null
      clipped.current = null
      el.style.height = ''
      el.style.transition = ''
      lastHeight.current = el.offsetHeight
      return
    }

    const from =
      timer.current !== null
        ? el.offsetHeight
        : (lastHeight.current ?? el.offsetHeight)

    el.style.transition = 'none'
    el.style.height = ''
    const to = el.offsetHeight
    lastHeight.current = to

    const settle = (): void => {
      // 定时器与关闭可能落在同一帧；不能在观察器锁高前先把旧尺寸丢掉。
      if (isClosingHost(el)) {
        update()
        return
      }
      el.style.height = ''
      el.style.transition = ''
      if (clipped.current !== null) {
        el.style.overflow = clipped.current
        clipped.current = null
      }
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
    }

    // 高度没变（比如只是文案变了）或用户要求减少动效：直接落定，不折腾
    if (
      Math.abs(to - from) < 1 ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      settle()
      return
    }

    // 动画期间外壳高度小于内容高度：临时裁切溢出，避免 overflow-y-auto 闪出滚动条。
    if (clipped.current === null) clipped.current = el.style.overflow
    el.style.overflow = 'clip'
    el.style.height = `${from}px`
    void el.offsetHeight
    el.style.transition = `height ${duration}ms cubic-bezier(0.32, 0.72, 0, 1)`
    el.style.height = `${to}px`

    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(settle, duration + 24)
  }, [ref, duration])

  /** Portal 可能晚于外层 effect 挂载，必须在 callback ref 里记录基准并绑定观察器。 */
  const attach = React.useCallback((el: T | null): void => {
    disconnect.current?.()
    disconnect.current = null
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    if (ref.current && (locked.current || clipped.current !== null)) {
      ref.current.style.height = ''
      ref.current.style.transition = ''
      ref.current.style.overflow = locked.current?.overflow ?? clipped.current ?? ''
    }
    locked.current = null
    clipped.current = null
    ref.current = el
    // 挂载时元素可能还藏在 `display: none` 的标签页里（读成 0）：不能把 0 记成基准，
    // 否则第一次切到这颗标签会从 0 动画长出来。
    lastHeight.current = el && el.getClientRects().length > 0 ? el.offsetHeight : null
    if (!el) return

    const stateObserver = new MutationObserver(update)
    stateObserver.observe(el, {
      attributes: true,
      attributeFilter: ['data-closed', 'data-ending-style'],
    })
    // 内容层不受外壳的过渡高度约束；观察它才能捕获输入换行、语音状态等独立更新。
    const content = contentRef?.current
    let contentHeight = content?.offsetHeight
    // 子组件自己的 state、异步内容、窗口缩放不一定让浮层外壳重渲染，也要更新关闭基准。
    // 过渡期间不覆盖目标高度，避免 ResizeObserver 把动画中间帧误记为下一次起点。
    const sizeObserver = new ResizeObserver(() => {
      if (content) {
        const height = content.offsetHeight
        if (height === contentHeight) return
        contentHeight = height
        update()
      } else if (isClosingHost(el)) update()
      else if (timer.current === null && !locked.current && el.getClientRects().length > 0) {
        lastHeight.current = el.offsetHeight
      }
    })
    sizeObserver.observe(content ?? el, { box: 'border-box' })
    disconnect.current = () => {
      stateObserver.disconnect()
      sizeObserver.disconnect()
    }
  }, [ref, update, contentRef])

  React.useLayoutEffect(() => {
    // 独立内容层由 ResizeObserver 在绘制前驱动；外壳每次重渲染不能重启同一段动画。
    if (!contentRef) update()
  })

  React.useEffect(
    () => () => {
      disconnect.current?.()
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    []
  )

  return attach
}
