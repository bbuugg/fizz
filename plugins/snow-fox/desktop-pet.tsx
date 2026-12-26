import * as React from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { Companion } from './companion'
import { clamp, inPetShape, pickDisplay, type Rect } from './desktop'
import type { Translate } from './messages'
import type { MotionRef } from './walk'

type Widget = NonNullable<PluginClientRenderContext['widget']>

/**
 * 把桌面挂件的窗口位置当作小麦在桌面上的位置：bounds/moveTo 都使用当前显示器工作区坐标，
 * 拖动、方向键、散步和甩抛移动的是整个挂件窗口。
 */
class DesktopStage {
  readonly screen = true
  private area: Rect
  private width: number
  private height: number
  private maxX: number
  private maxY: number
  private x: number
  private y: number
  private tx: number
  private ty: number
  private at = 0
  private refreshing = false
  private blocked = false

  constructor(private readonly widget: Widget, bounds: Rect, area: Rect) {
    this.area = area
    this.width = bounds.width
    this.height = bounds.height
    this.maxX = Math.max(0, area.width - bounds.width)
    this.maxY = Math.max(0, area.height - bounds.height)
    this.x = this.tx = clamp(Math.round(bounds.x - area.x), 0, this.maxX)
    this.y = this.ty = clamp(Math.round(bounds.y - area.y), 0, this.maxY)
  }

  private refresh() {
    if (this.refreshing) return
    this.refreshing = true
    void Promise.all([this.widget.getBounds(), this.widget.getDisplays()]).then(([bounds, displays]) => {
      const area = pickDisplay(bounds, displays)
      if (!area) return
      this.area = area
      this.width = bounds.width
      this.height = bounds.height
      this.maxX = Math.max(0, area.width - bounds.width)
      this.maxY = Math.max(0, area.height - bounds.height)
      this.x = this.tx = clamp(Math.round(bounds.x - area.x), 0, this.maxX)
      this.y = this.ty = clamp(Math.round(bounds.y - area.y), 0, this.maxY)
      this.at = 0
    }).catch(() => {}).finally(() => { this.refreshing = false; this.blocked = false })
  }

  /** 宿主手柄或「移至下一显示器」移动了窗口后，空闲 140ms 再同步实际位置，避免和逐帧移动打架。 */
  private sync() {
    if (document.hidden || performance.now() - this.at <= 140) return
    const sx = Math.round(window.screenX)
    const sy = Math.round(window.screenY)
    if (sx < this.area.x - 1 || sx + this.width > this.area.x + this.area.width + 1 ||
        sy < this.area.y - 1 || sy + this.height > this.area.y + this.area.height + 1) {
      // 换了显示器：等新工作区取回来再动窗口，否则按旧屏幕的边界会把小麦拉回去。
      this.blocked = true
      this.refresh()
      return
    }
    const x = clamp(sx - this.area.x, 0, this.maxX)
    const y = clamp(sy - this.area.y, 0, this.maxY)
    if (x !== this.tx || y !== this.ty) {
      this.x = this.tx = x
      this.y = this.ty = y
    }
  }

  bounds() {
    this.sync()
    // left/top 取窗口在工作区中的负坐标，walk.ts 的 clientX - left 正好得到工作区内的指针位置。
    return { x: this.x, y: this.y, maxX: this.maxX, maxY: this.maxY, left: -this.x, top: -this.y }
  }

  moveTo(x: number, y: number) {
    if (this.blocked) return
    const nx = clamp(Math.round(x), 0, this.maxX)
    const ny = clamp(Math.round(y), 0, this.maxY)
    this.x = nx
    this.y = ny
    if (nx === this.tx && ny === this.ty) return
    this.tx = nx
    this.ty = ny
    this.at = performance.now()
    this.widget.setPosition(this.area.x + nx, this.area.y + ny)
  }
}

function useDeskControl(widget: Widget): MotionRef | null {
  const control = React.useRef<DesktopStage | null>(null)
  const [ready, setReady] = React.useState(false)
  React.useEffect(() => {
    let alive = true
    control.current = null
    setReady(false)
    const create = (bounds: Rect, displays: Rect[]) => {
      if (!alive) return
      const area = pickDisplay(bounds, displays)
      if (!area) return
      control.current = new DesktopStage(widget, bounds, area)
      setReady(true)
    }
    void Promise.all([widget.getBounds(), widget.getDisplays()])
      .then(([bounds, displays]) => create(bounds, displays))
      .catch(() => {
        const width = window.innerWidth || 280
        const height = window.innerHeight || 360
        const display = screen as Screen & { availLeft?: number; availTop?: number }
        create(
          { x: Math.round(window.screenX), y: Math.round(window.screenY), width, height },
          [{
            x: display.availLeft ?? 0,
            y: display.availTop ?? 0,
            width: display.availWidth || width,
            height: display.availHeight || height
          }]
        )
      })
    return () => { alive = false }
  }, [widget])
  return ready ? (control as unknown as MotionRef) : null
}

/** 独立桌面窗口里的小麦：宿主提供了 ctx.widget，没有 OverlayWidget。 */
export function DesktopPet({ context, widget, status, t }: {
  context: PluginClientRenderContext
  widget: Widget
  status: PluginClientRenderContext['agentStatus']
  t: Translate
}) {
  const control = useDeskControl(widget)
  React.useEffect(() => widget.setHitTest((x: number, y: number) => {
    // 小窝面板打开时整窗接收点击，点空白处才能正常关闭浮层。
    if (document.querySelector('.wc-desk .wheat-fox[data-open="true"]')) return true
    const stage = document.querySelector<HTMLElement>('.wc-desk .wc-stage')
    if (stage) {
      const r = stage.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return inPetShape(x, y, r)
    }
    const hit = document.elementFromPoint(x, y)
    return !!hit?.closest('.wc-tools, .wc-den')
  }), [widget])
  if (!control) return null
  return (
    <div className="wc-desk">
      <Companion context={context} t={t} control={control} status={status ?? 'idle'} />
    </div>
  )
}
