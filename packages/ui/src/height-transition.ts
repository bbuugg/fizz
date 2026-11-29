/**
 * 「内容变了，高度跟着动」——给**高度由内容撑开**的浮层补一段高度动画。
 *
 * 用在：选择器面板（`picker-panel.tsx` 的 `PickerPanel`）、对话框（`dialog.tsx` 的
 * `DialogContent`）。两处都是「面板高度 = 内容高度」，一改内容就「啪」地跳一截。
 *
 * ## 为什么不能只用 CSS
 *
 * `transition: height` 对 `height: auto` 无效：两个状态的计算值都是 `auto`，
 * 浏览器认为没变化，压根不会触发过渡（`interpolate-size: allow-keywords` 也只解决
 * 「从定值过渡到 auto」，auto → auto 仍然不动）。所以只能量出来再手动过渡 —— 也就是 FLIP：
 *
 * 1. 读**旧高度**：动画在跑时取 `getBoundingClientRect()` 的**插值**（连续输入时不回跳），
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
 * **关场里一律不动画**（见 {@link isClosingHost}）：Base UI 卸载浮层前会等这个元素上的
 * **所有**动画结束，多补的这段高度过渡会把节点拖过退场 keyframes —— `animate-out` 默认
 * `fill-mode: none`，一结束就弹回不透明，看着就是「关掉 → 又亮着弹一下 → 才消失」。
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
  duration = DEFAULT_DURATION
): React.RefCallback<T> {
  /** 上一段动画的目标高度：没有动画在跑时它就是当前高度 */
  const lastHeight = React.useRef<number | null>(null)
  const timer = React.useRef<number | null>(null)

  /**
   * 必须把返回的 callback 接到 DOM ref：Portal 首次会在外层 layout effect 跑完后才
   * 挂载节点，单读 ref.current 会漏记初始高度，把第一次切页误当成「首帧不动画」。
   * 挂载时立即记高度，卸载时清掉旧基准；callback 身份稳定，普通重渲染不重新初始化。
   */
  const attach = React.useCallback((el: T | null): void => {
    ref.current = el
    lastHeight.current = el?.offsetHeight ?? null
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [ref])

  // 每次渲染都跑：内容变没变只有量了才知道（高度是算出来的，props 上看不出来）
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return

    // 关场里内容怎么变都无所谓了（整块正在淡出）：把行内高度与过渡清干净，
    // 让节点按退场动画的时间准时卸载，别多留一段
    if (isClosingHost(el)) {
      lastHeight.current = null
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
      el.style.height = ''
      el.style.transition = ''
      return
    }

    const from =
      timer.current !== null
        ? el.getBoundingClientRect().height
        : (lastHeight.current ?? el.offsetHeight)

    el.style.transition = 'none'
    el.style.height = ''
    const to = el.offsetHeight
    lastHeight.current = to

    const settle = (): void => {
      el.style.height = ''
      el.style.transition = ''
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

    el.style.height = `${from}px`
    void el.offsetHeight
    el.style.transition = `height ${duration}ms cubic-bezier(0.32, 0.72, 0, 1)`
    el.style.height = `${to}px`

    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(settle, duration + 24)
  })

  React.useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    []
  )

  return attach
}
