import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { createContext, useEffect, useContext, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { GripVertical } from 'lucide-react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { PluginClientSurface } from './PluginClientSurface'
import type { PluginClientRenderContext } from './plugin-client'
import { clampWidget, nextCorner, type Point } from './overlay-position'

const Scope = createContext('')
type WidgetProps = ComponentProps<NonNullable<PluginClientRenderContext['OverlayWidget']>>

/** 不在每次 app 重渲染时重建组件类型，否则浮窗的内部状态、指针捕获都会丢。 */
function OverlayWidget({ id, ...props }: WidgetProps) {
  const scope = useContext(Scope)
  const storageKey = `fizz:overlay:${scope}:${encodeURIComponent(id)}`
  return <Widget key={storageKey} storageKey={storageKey} {...props} />
}

function Widget({ storageKey, initial, autoHideHandle, hideHandle, controllerRef, children }: Omit<WidgetProps, 'id'> & { storageKey: string }) {
  const t = useT()
  const area = useRef<HTMLDivElement>(null)
  const widget = useRef<HTMLDivElement>(null)
  const start = useRef(initial ?? { x: 16, y: 16 })
  const position = useRef(start.current)
  const drag = useRef<{ pointer: number; x: number; y: number; origin: Point } | null>(null)
  const moved = useRef(false)
  const [announcement, setAnnouncement] = useState('')

  function bounds() {
    const frame = area.current!
    const node = widget.current!
    return { x: Math.max(0, frame.clientWidth - node.offsetWidth), y: Math.max(0, frame.clientHeight - node.offsetHeight) }
  }

  function move(point: Point) {
    const frame = area.current!
    const node = widget.current!
    position.current = clampWidget(point, { width: frame.clientWidth, height: frame.clientHeight }, { width: node.offsetWidth, height: node.offsetHeight })
    node.style.transform = `translate(${position.current.x}px, ${position.current.y}px)`
  }

  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify(position.current)) } catch { /* 禁用本地存储时仅本窗口有效 */ }
    const { x, y } = position.current
    const max = bounds()
    setAnnouncement(`${x > max.x / 2 ? t('右侧') : t('左侧')} · ${y > max.y / 2 ? t('下方') : t('上方')}`)
  }

  useLayoutEffect(() => {
    let point = start.current
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
      if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) point = saved
    } catch { /* 位置缓存不可用时用插件给的初始位置 */ }
    move(point)
    const observer = new ResizeObserver(() => {
      if (area.current && widget.current) move(position.current)
    })
    observer.observe(area.current!)
    observer.observe(widget.current!)
    return () => observer.disconnect()
  }, [storageKey])

  useImperativeHandle(controllerRef, () => ({
    bounds() {
      const max = bounds()
      const { left, top } = area.current!.getBoundingClientRect()
      return { ...position.current, maxX: max.x, maxY: max.y, left, top }
    },
    moveTo(x, y, remember = false) {
      move({ x, y })
      if (remember) save()
    }
  }))

  const label = t('拖动或用方向键移动，点击切换角落')
  return (
    <div ref={area} className="pointer-events-none absolute" style={{
      top: 'var(--safe-area-inset-top, 0px)', bottom: 'var(--safe-area-inset-bottom, 0px)',
      left: 'var(--safe-area-inset-left, 0px)', right: 'var(--safe-area-inset-right, 0px)'
    }}>
      <div ref={widget} className="group/overlay-widget app-no-drag pointer-events-auto absolute left-0 top-0 flex max-h-full max-w-full items-start focus-within:z-10">
        {!hideHandle && <button type="button" aria-label={label} title={label}
          className={cn(
            'flex h-8 w-6 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded-md border bg-background text-muted-foreground shadow-sm hover:text-foreground active:cursor-grabbing',
            autoHideHandle && 'absolute left-0 top-0 z-10 opacity-0 transition-opacity group-hover/overlay-widget:opacity-100 group-focus-within/overlay-widget:opacity-100 [@media(hover:none)]:opacity-100'
          )}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary || drag.current) return
            event.currentTarget.setPointerCapture(event.pointerId)
            moved.current = false
            drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, origin: position.current }
          }}
          onPointerMove={event => {
            const from = drag.current
            if (!from || from.pointer !== event.pointerId) return
            const dx = event.clientX - from.x
            const dy = event.clientY - from.y
            if (!moved.current && Math.hypot(dx, dy) < 4) return
            moved.current = true
            move({ x: from.origin.x + dx, y: from.origin.y + dy })
          }}
          onLostPointerCapture={event => {
            if (drag.current?.pointer !== event.pointerId) return
            drag.current = null
            if (moved.current) save()
          }}
          onClick={event => {
            if (event.detail && moved.current) return
            move(nextCorner(position.current, bounds()))
            save()
          }}
          onKeyDown={event => {
            const step = event.shiftKey ? 1 : 12
            const { x, y } = position.current
            const targets: Record<string, Point> = {
              ArrowLeft: { x: x - step, y }, ArrowRight: { x: x + step, y },
              ArrowUp: { x, y: y - step }, ArrowDown: { x, y: y + step }
            }
            if (!Object.hasOwn(targets, event.key)) return
            event.preventDefault()
            event.stopPropagation()
            move(targets[event.key])
            save()
          }}
        ><GripVertical className="size-4" /></button>}
        <span className="sr-only" aria-live="polite">{announcement}</span>
        <div className="min-w-0 max-h-full overflow-auto">{children}</div>
      </div>
    </div>
  )
}

/** 全屏绘制层不拦截工作台输入，交互由插件局部开启。层级低于模态框。 */
export function PluginOverlays({ app, zIndex = 30 }: { app: AgentApp; zIndex?: number }) {
  const surfaces = usePluginSurfaces(app)
  const overlays = surfaces.filter(surface => surface.placement === 'overlay')
  const desktop = getAgentHostOrNull()?.capabilities.desktopWidgets
  const enabled = overlays.length > 0 || (!!desktop && surfaces.some(s => s.placement === 'desktop-widget'))
  const agentStatus = useAgentStore(state => {
    if (!enabled) return 'idle'
    const ids = Object.keys(state.runningConversations)
    if (ids.some(id => state.slices[id]?.pendingConfirms.length)) return 'approval'
    return ids.length ? 'working' : 'idle'
  })
  useEffect(() => { desktop?.report(agentStatus) }, [desktop, agentStatus])
  if (!overlays.length) return null
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" style={{ zIndex }}>
      {overlays.map(surface => {
        const key = `${encodeURIComponent(surface.pluginId)}:${encodeURIComponent(surface.id)}`
        return (
          <Scope.Provider key={key} value={key}>
            <PluginClientSurface app={app} pluginId={surface.pluginId} kind="view" id={surface.id}
              clientRev={surface.clientRev} inline agentStatus={agentStatus} OverlayWidget={OverlayWidget} className="absolute inset-0" />
          </Scope.Provider>
        )
      })}
    </div>
  )
}
