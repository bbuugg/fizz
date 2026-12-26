import { useEffect, useMemo, useRef, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/agent-kit/features/plugins/plugin-client'
import { GripHorizontal, X } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import type { WidgetStatus } from '@fizz/contracts/agent-api'
import { AppToaster } from '@fizz/agent-kit/shared/components/AppToaster'
import { ConfirmProvider } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { useAgentAppView } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { PluginClientSurface } from '@fizz/agent-kit/features/plugins/PluginClientSurface'
import { resolveTheme } from '@fizz/agent-kit'
import { desktopHost } from './host'
import { widgetDragHandle } from './widget-drag'

function report(type: 'ready' | 'failed') { window.fizzWindow.widgetRequest({ type }) }

export function WidgetRoot({ widgetKey }: { widgetKey: string }) {
  const app = useAgentAppView(null)
  const tr = useT()
  const definition = widgetKey.split('#')[0]
  const surface = usePluginSurfaces(app).find(s => s.key === definition && s.placement === 'desktop-widget')
  const hitTest = useRef<((x: number, y: number) => boolean) | null>(null)
  const widget = useMemo<NonNullable<PluginClientRenderContext['widget']>>(() => {
    const bridge = window.fizzWindow
    return {
      instanceId: widgetKey,
      close: () => bridge.widgetRequest({ type: 'close' }),
      setPosition: (x, y) => bridge.widgetRequest({ type: 'position', x, y }),
      setSize: (width, height) => bridge.widgetRequest({ type: 'size', width, height }),
      setAlwaysOnTop: pinned => bridge.widgetRequest({ type: 'pin', pinned }),
      setClickThrough: pass => bridge.widgetRequest({ type: 'pass', pass }),
      getBounds: async () => (await bridge.widgetInfo()).bounds,
      getDisplays: async () => (await bridge.widgetInfo()).displays,
      setHitTest(test) {
        hitTest.current = test
        return () => { if (hitTest.current === test) hitTest.current = null }
      }
    }
  }, [widgetKey])
  const dragHandle = useMemo(() => widgetDragHandle(widget.setPosition), [widget])
  const [status, setStatus] = useState<WidgetStatus>('idle')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let pressed = false
    const down = () => { pressed = true }
    const up = () => { pressed = false }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', up)
    const off = window.fizzWindow.onWidget(event => {
      if (event.type === 'status') setStatus(event.status)
      if (event.type !== 'cursor') return
      // 自动模式以 DOM 命中区为准；透明画布可自行设置 pointer-events。
      const hit = document.elementFromPoint(event.x, event.y)
      let active = !!(hit && !hit.matches('html,body,#root,[data-widget-shell],.widget-slot'))
      if (hitTest.current && hit?.closest('[data-widget-shell]') && !hit.closest('[data-widget-controls]')) {
        try { active = hitTest.current(event.x, event.y) === true }
        catch { hitTest.current = null }
      }
      window.fizzWindow.widgetRequest({ type: 'hit', active: pressed || active })
    })
    return () => {
      off()
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', up)
    }
  }, [])
  if (!surface) return null
  const move = tr('移动挂件（方向键移动）')
  return <ConfirmProvider>
    <div data-widget-shell="" className="group fixed inset-0 overflow-hidden" style={{ background: surface.widget?.transparent === false ? 'var(--background)' : 'transparent' }}>
      <PluginClientSurface key={surface.clientRev} app={app} id={surface.id} kind="view" pluginId={surface.pluginId}
        clientRev={surface.clientRev} inline widget={widget} agentStatus={status} onWidgetState={report} className="widget-slot absolute inset-0" />
      <div data-widget-controls="" className="absolute top-0 right-0 z-10 flex max-w-full justify-end opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
        {surface.widget?.draggable !== false && <Button {...dragHandle} variant="secondary" size="sm"
          title={move} aria-label={move} onKeyDown={e => {
            const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
            const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
            if (!dx && !dy) return
            e.preventDefault()
            window.fizzWindow.widgetRequest({ type: 'move', dx: dx * 16, dy: dy * 16 })
            setNotice(dx ? dx > 0 ? tr('向右移动') : tr('向左移动') : dy > 0 ? tr('向下移动') : tr('向上移动'))
          }}><GripHorizontal /></Button>}
        <Button variant="secondary" size="sm" className="app-no-drag size-6 p-0" aria-label={tr('关闭挂件')}
          onClick={() => window.fizzWindow.widgetRequest({ type: 'close' })}><X /></Button>
      </div>
      <span className="sr-only" aria-live="polite">{notice}</span>
    </div>
    <AppToaster theme={resolveTheme(desktopHost.loadTheme())} />
  </ConfirmProvider>
}
