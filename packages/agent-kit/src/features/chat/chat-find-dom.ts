/** 搜索只滚消息容器中的具体文字，不再与消息目录的「滚到消息顶部」争抢位置。 */
export function revealSearchRange(range: Range, scroll: HTMLElement): boolean {
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return false
  const box = scroll.getBoundingClientRect()
  const top = scroll.scrollTop + rect.top - box.top - (scroll.clientHeight - rect.height) / 2
  scroll.scrollTop = Math.max(0, top)
  return true
}

/**
 * 正文可能尚未提交、附近占位恢复实测高度、代码高亮异步完成：不能赌两帧之后布局就稳定。
 * 短暂观察内容与尺寸变化；稳定 280ms 后停止纠偏，最迟 1600ms 断开，且用户操作立即让路。
 * draw 每次现建 Range，返回是否已经量到目标文字；清理会取消旧命中所有在途工作。
 */
export function trackSearchMatch(
  scroll: HTMLElement,
  draw: (reveal: boolean) => boolean,
  shouldReveal: boolean,
  onInterrupt?: () => void
): () => void {
  // 常规流式更新仍由 ChatFind 的 250ms 节流驱动，不挂逐 token 的 DOM 观察器。
  if (!shouldReveal) {
    const frame = requestAnimationFrame(() => { draw(false) })
    return () => cancelAnimationFrame(frame)
  }
  let revealing: boolean = shouldReveal
  let disposed = false
  let frame = 0
  let quietTimer = 0
  const schedule = () => {
    if (disposed || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (draw(revealing) && revealing) {
        window.clearTimeout(quietTimer)
        quietTimer = window.setTimeout(() => { revealing = false }, 280)
      }
    })
  }
  const resize = new ResizeObserver(schedule)
  resize.observe(scroll)
  if (scroll.firstElementChild) resize.observe(scroll.firstElementChild)
  const mutation = new MutationObserver(schedule)
  mutation.observe(scroll, { childList: true, characterData: true, subtree: true })
  const stopRevealing = () => {
    revealing = false
    onInterrupt?.()
  }
  for (const event of ['wheel', 'touchstart', 'pointerdown']) {
    scroll.addEventListener(event, stopRevealing, { passive: true })
  }
  const dispose = () => {
    disposed = true
    cancelAnimationFrame(frame)
    window.clearTimeout(quietTimer)
    window.clearTimeout(maxTimer)
    resize.disconnect()
    mutation.disconnect()
    for (const event of ['wheel', 'touchstart', 'pointerdown']) scroll.removeEventListener(event, stopRevealing)
  }
  const maxTimer = window.setTimeout(dispose, 1600)
  schedule()
  return dispose
}
