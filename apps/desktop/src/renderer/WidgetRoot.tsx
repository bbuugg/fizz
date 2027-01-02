import { useEffect, useMemo, useRef, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/agent-kit/features/plugins/plugin-client'
import { GripVertical, Settings, X } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import type { WidgetStatus } from '@fizz/plugin'
import { AppToaster } from '@fizz/agent-kit/shared/components/AppToaster'
import { ConfirmProvider } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { useAgentAppView } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { PluginClientSurface } from '@fizz/agent-kit/features/plugins/PluginClientSurface'
import { applyThemeClass, resolveTheme } from '@fizz/agent-kit'
import { desktopHost } from './host'
import { widgetDragHandle } from './widget-drag'

function report(type: 'ready' | 'failed') { window.fizzWindow.widgetRequest({ type }) }

/** 挂件窗口没有设置页，靠 storage（主窗口切主题）与 prefers-color-scheme（跟随系统）实时补上亮暗切换。 */
function useWidgetTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => resolveTheme(desktopHost.loadTheme()))
  useEffect(() => {
    const apply = () => {
      const next = resolveTheme(desktopHost.loadTheme())
      applyThemeClass(next)
      setTheme(current => (current === next ? current : next))
    }
    apply()
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', apply)
    window.addEventListener('storage', apply)
    return () => {
      media.removeEventListener('change', apply)
      window.removeEventListener('storage', apply)
    }
  }, [])
  return theme
}

export function WidgetRoot({ widgetKey }: { widgetKey: string }) {
  const theme = useWidgetTheme()
  const app = useAgentAppView(null)
  const tr = useT()
  const language = useLanguage()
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
  const pluginName = localizePluginText(surface.pluginI18n, language, 'name', surface.pluginName)
  const openSettings = () => window.fizzWindow.widgetRequest({
    type: 'settings',
    pluginId: surface.pluginId,
    title: pluginName
  })
  return <ConfirmProvider>
    <div data-widget-shell="" className="group fixed inset-0 overflow-hidden" style={{ background: surface.widget?.transparent === false ? 'var(--background)' : 'transparent' }}>
      <PluginClientSurface key={surface.clientRev} app={app} id={surface.id} kind="view" pluginId={surface.pluginId}
        clientRev={surface.clientRev} inline widget={widget} agentStatus={status} onWidgetState={report} className="widget-slot absolute inset-0" />
      <div data-widget-controls="" className="absolute top-1.5 right-1.5 z-10 flex max-w-full items-center gap-0.5 rounded-full border border-border/70 bg-background/80 p-0.5 shadow-sm backdrop-blur-md transition duration-150 -translate-y-0.5 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 focus-within:translate-y-0 focus-within:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100">
        {surface.widget?.draggable !== false && <Button {...dragHandle} variant="bare" size="icon-xs"
          title={move} aria-label={move} onKeyDown={e => {
            const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
            const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
            if (!dx && !dy) return
            e.preventDefault()
            window.fizzWindow.widgetRequest({ type: 'move', dx: dx * 16, dy: dy * 16 })
            setNotice(dx ? dx > 0 ? tr('向右移动') : tr('向左移动') : dy > 0 ? tr('向下移动') : tr('向上移动'))
          }}><GripVertical className="size-3.5" /></Button>}
        <Button variant="bare" size="icon-xs" className="app-no-drag rounded-full p-0 text-muted-foreground hover:bg-foreground/10 hover:text-foreground active:bg-foreground/15" title={tr('插件设置')} aria-label={tr('插件设置')}
          onClick={openSettings}><Settings className="size-3.5" /></Button>
        <Button variant="bare" size="icon-xs" className="app-no-drag rounded-full p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive active:bg-destructive/15" title={tr('关闭挂件')} aria-label={tr('关闭挂件')}
          onClick={() => window.fizzWindow.widgetRequest({ type: 'close' })}><X className="size-3.5" /></Button>
      </div>
      <span className="sr-only" aria-live="polite">{notice}</span>
    </div>
    <AppToaster theme={theme} />
  </ConfirmProvider>
}
