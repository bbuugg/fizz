/** half 组的自然展开高度：收起时也测量内层内容，避免首次展开依赖 auto / 百分比插值。 */
export function observeSidebarGroupHeight(
  content: HTMLElement,
  natural: HTMLElement,
  onHeight: (height: number) => void
): () => void {
  const container = content.parentElement
  if (!container) return () => {}

  const measure = (): void => {
    // 外层可能正在从 0 展开，不能读它的可见高度或 scrollHeight 来当自然高度。
    // 内层不参与 flex 收缩；加回外层 padding / border，与 border-box 的 basis 一致。
    const style = getComputedStyle(content)
    const number = (value: string): number => Number.parseFloat(value) || 0
    const inset = number(style.paddingTop) + number(style.paddingBottom) +
      number(style.borderTopWidth) + number(style.borderBottomWidth)
    const parentStyle = getComputedStyle(container)
    const available = container.clientHeight - number(parentStyle.paddingTop) - number(parentStyle.paddingBottom)
    onHeight(Math.max(0, Math.min(natural.getBoundingClientRect().height + inset, available / 2)))
  }

  const observer = new ResizeObserver(measure)
  observer.observe(natural)
  observer.observe(container)
  // 初始收起时就建立数值终点；不能等拖动或首次点开才测量。
  measure()
  return () => observer.disconnect()
}
