import * as React from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { nearbySeat, usePerch } from './perch'
import { integrate, release, type Flight, type Sample } from './physics'
import { stepToward, type Point } from './life'

type WidgetProps = React.ComponentProps<NonNullable<PluginClientRenderContext['OverlayWidget']>>
type Controller = NonNullable<WidgetProps['controllerRef']> extends React.Ref<infer C> ? C : never
export type MotionRef = React.RefObject<Controller | null>
type Stage = Controller & { screen?: boolean }

/** 自动移动只改临时坐标；手动拖动/键盘操作才把新家写入宿主。 */
export function useWalk(ref: MotionRef, paused: boolean, wander: boolean, chase: boolean, power: number) {
  const button = React.useRef<HTMLButtonElement>(null)
  const samples = React.useRef<Sample[]>([])
  const motion = React.useRef({ wind: 0, fall: 0, impact: 0, at: 0, stride: 0 })
  const raf = React.useRef(0)
  const [flying, setFlying] = React.useState(false)
  function cancel() {
    cancelAnimationFrame(raf.current)
    setFlying(false)
  }
  React.useEffect(() => () => cancelAnimationFrame(raf.current), [])
  function launch(body: Flight) {
    let last = performance.now()
    setFlying(true)
    function step(time: number) {
      const control = ref.current
      if (!control) return cancel()
      const result = integrate(body, control.bounds(), Math.max(0, time - last) / 1000)
      last = time
      body = result.body
      motion.current = { stride: 0, wind: body.vx / 1200, fall: body.vy / 1400, impact: result.impact || motion.current.impact * .86, at: time }
      control.moveTo(body.x, body.y, result.done)
      if (result.done) return cancel()
      raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
  }
  const perch = usePerch(ref)
  const { seated } = perch
  const [direction, setDirection] = React.useState<'left' | 'right' | ''>('')
  const [dragging, setDragging] = React.useState(false)
  const drag = React.useRef<{ pointer: number; start: Point; origin: Point } | null>(null)
  const moved = React.useRef(false)
  const holdUntil = React.useRef(0)
  const hovered = React.useRef(false)

  React.useEffect(() => {
    if (paused || seated || dragging || flying || (!wander && !chase)) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let timer = 0
    let last = 0
    let target: Point | null = null
    let seek = false
    let chasing = false
    let chaseUntil = 0
    let nextChase = 0
    const now = () => performance.now()
    function schedule() {
      window.clearTimeout(timer)
      if (wander && !document.hidden && !reduced.matches) timer = window.setTimeout(stroll, 14000 + Math.random() * 22000)
    }
    function stop() {
      if (chasing) nextChase = now() + 9000
      chasing = false
      seek = false
      target = null
      cancelAnimationFrame(frame)
      frame = 0
      setDirection('')
      schedule()
    }
    function blocked() {
      return document.hidden || reduced.matches || !!drag.current || hovered.current || now() < holdUntil.current
    }
    function tick(time: number) {
      const control = ref.current
      if (!control || !target || blocked() || (chasing && time > chaseUntil)) return stop()
      const pos = control.bounds()
      const dt = Math.max(1, Math.min(time - last, 50)) / 1000
      last = time
      const next = stepToward(pos, target, dt * (chasing ? 185 : 52), chasing ? 12 : 1)
      if (!next) {
        if (seek && button.current) {
          perch.settle(button.current)
          window.clearTimeout(rest.current)
          rest.current = window.setTimeout(perch.leave, 24000)
        }
        return stop()
      }
      const x = Math.max(0, Math.min(next.x, pos.maxX))
      const y = Math.max(0, Math.min(next.y, pos.maxY))
      if (Math.hypot(pos.x - x, pos.y - y) < .01) return stop()
      // 一步约为画布宽的 16%，用实际位移而非时间推进，追逐和散步不会同速踏步。
      const width = button.current?.clientWidth || 216
      motion.current.stride += Math.PI * Math.hypot(x - pos.x, y - pos.y) / (.16 * width)
      setDirection(target.x < pos.x ? 'left' : 'right')
      control.moveTo(x, y)
      frame = requestAnimationFrame(tick)
    }
    function begin(point: Point) {
      target = point
      if (frame) return
      last = now()
      frame = requestAnimationFrame(tick)
    }
    function stroll() {
      if (!ref.current || blocked() || frame) return schedule()
      const pos = ref.current.bounds()
      const seat = button.current && Math.random() < .45 && nearbySeat(button.current, pos)
      if (seat) { seek = true; return begin(seat) }
      const sign = pos.x > pos.maxX / 2 ? -1 : 1
      begin({ x: Math.min(pos.maxX, Math.max(0, pos.x + sign * (65 + Math.random() * 100))), y: pos.y })
    }
    function follow(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || event.buttons || blocked() || now() < nextChase || !ref.current) return
      const pos = ref.current.bounds()
      const point = { x: event.clientX - pos.left - 79, y: event.clientY - pos.top - 98 }
      const d = Math.hypot(point.x - pos.x, point.y - pos.y)
      if (d < 145) {
        if (chasing) stop()
        return
      }
      if (d > 400) return
      seek = false
      chasing = true
      chaseUntil = now() + 2600
      begin(point)
    }
    schedule()
    if (chase) window.addEventListener('pointermove', follow, { passive: true })
    document.addEventListener('visibilitychange', stop)
    reduced.addEventListener('change', stop)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', follow)
      document.removeEventListener('visibilitychange', stop)
      reduced.removeEventListener('change', stop)
      setDirection('')
    }
  }, [ref, paused, seated, dragging, flying, wander, chase])

  const rest = React.useRef(0)
  React.useEffect(() => () => window.clearTimeout(rest.current), [])
  function point(event: { clientX: number; clientY: number; screenX: number; screenY: number }) {
    const screen = !!(ref.current as Stage | null)?.screen
    return screen ? { x: event.screenX, y: event.screenY } : { x: event.clientX, y: event.clientY }
  }

  const stage: React.ButtonHTMLAttributes<HTMLButtonElement> = {
    onPointerDown(event) {
      if (!event.isPrimary || event.button !== 0 || !ref.current || drag.current) return
      cancel()
      window.clearTimeout(rest.current)
      // 桌面挂件拖动时窗口本身在被 setPosition 移动；用屏幕坐标算位移，避免局部坐标跟着窗口漂移。
      const start = point(event)
      samples.current = [{ ...start, time: performance.now() }]
      moved.current = false
      drag.current = { pointer: event.pointerId, start, origin: ref.current.bounds() }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove(event) {
      const from = drag.current
      if (!from || event.pointerId !== from.pointer) return
      const pointAt = point(event)
      const dx = pointAt.x - from.start.x
      const dy = pointAt.y - from.start.y
      if (!moved.current && Math.hypot(dx, dy) < 5) return
      if (!moved.current) perch.leave()
      moved.current = true
      const time = performance.now()
      const last = samples.current.at(-1)!
      const dt = Math.max(8, time - last.time)
      samples.current = [...samples.current.filter(s => time - s.time < 110), { ...pointAt, time }]
      motion.current = { stride: 0, wind: Math.tanh((pointAt.x - last.x) / dt), fall: Math.tanh((pointAt.y - last.y) / dt), impact: 0, at: time }
      setDragging(true)
      ref.current?.moveTo(from.origin.x + dx, from.origin.y + dy)
    },
    onPointerCancel() { samples.current = [] },
    onLostPointerCapture(event) {
      if (event.pointerId !== drag.current?.pointer) return
      drag.current = null
      setDragging(false)
      // 只是点一下摸头不算「手动安置」，别让一次点击把散步停掉半分钟
      if (moved.current && ref.current) {
        const { x, y } = ref.current.bounds()
        holdUntil.current = nowPlusRest()
        const flight = !window.matchMedia('(prefers-reduced-motion: reduce)').matches && release(samples.current, performance.now(), { x, y }, power)
        if (flight) return launch(flight)
        ref.current.moveTo(x, y, true)
        perch.settle(event.currentTarget)
      }
    },
    onClickCapture(event) {
      if (event.detail && moved.current) event.stopPropagation()
    },
    onKeyDown(event) {
      if (!ref.current || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      const { x, y } = ref.current.bounds()
      cancel()
      window.clearTimeout(rest.current)
      const step = event.shiftKey ? 1 : 12
      ref.current.moveTo(x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0), y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0), true)
      perch.settle(event.currentTarget, true)
      holdUntil.current = nowPlusRest()
    }
  }
  return { stage, button, motion, flying, direction, dragging, hovered, seated, leave() { cancel(); perch.leave(); holdUntil.current = nowPlusRest() } }
}

function nowPlusRest() { return performance.now() + 30000 }
