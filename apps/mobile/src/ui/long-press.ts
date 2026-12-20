/** 可测试的长按状态机；不阻止默认触摸行为，滚动仍交给浏览器。 */
export function createLongPress(onPress: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let origin: { x: number; y: number } | undefined
  let suppressClick = false

  const cancel = (): void => {
    clearTimeout(timer)
    timer = undefined
    origin = undefined
  }
  const trigger = (): void => {
    cancel()
    suppressClick = true
    onPress()
  }

  return {
    cancel,
    trigger,
    start(x: number, y: number): void {
      cancel()
      suppressClick = false
      origin = { x, y }
      timer = setTimeout(trigger, 500)
    },
    move(x: number, y: number): void {
      if (origin && (Math.abs(x - origin.x) > 10 || Math.abs(y - origin.y) > 10)) cancel()
    },
    consumeClick(): boolean {
      const consumed = suppressClick
      suppressClick = false
      return consumed
    },
  }
}
