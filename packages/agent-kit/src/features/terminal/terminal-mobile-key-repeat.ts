/** 虚拟按键的连发状态机：不依赖 DOM，触摸生命周期由 MobileKey 接入。 */
const REPEAT_DELAY = 400
const REPEAT_INTERVAL = 70

export function createMobileKeyRepeat(onPress: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pointerId: number | null = null
  let suppressPointerClick = false

  function tick(): void {
    if (pointerId === null) return
    // 先排下一次，再调用业务；业务里即使卸载按键，stop() 也能清掉所有后续发送。
    timer = setTimeout(tick, REPEAT_INTERVAL)
    onPress()
  }

  return {
    start(id: number): void {
      if (pointerId !== null) return
      pointerId = id
      suppressPointerClick = true
      timer = setTimeout(tick, REPEAT_DELAY)
      onPress()
    },
    stop(id?: number): void {
      if (id !== undefined && id !== pointerId) return
      pointerId = null
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    },
    click(detail: number): void {
      // 指针按下时已经发送，松手的 click 只吞一次；键盘 / 读屏激活（detail=0）仍走原生 click。
      if (detail !== 0 && suppressPointerClick) {
        suppressPointerClick = false
        return
      }
      onPress()
    }
  }
}
