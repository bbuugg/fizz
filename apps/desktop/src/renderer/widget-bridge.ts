import type { DesktopWidgets } from '@fizz/agent-client/host'
import type { WidgetState } from '@fizz/contracts/agent-api'

/** 只有工作台持有管理接口；子窗口的窄接口由桌面壳消费，不注入插件上下文。 */
export function widgetBridge(): DesktopWidgets | undefined {
  const bridge = window.fizzWindow
  if (!bridge?.onWidget || bridge.widgetKey) return undefined
  let windows: WidgetState[] = []
  const listeners = new Set<() => void>()
  bridge.onWidget(event => {
    if (event.type !== 'state') return
    windows = event.windows
    listeners.forEach(notify => notify())
  })
  bridge.widgetRequest({ type: 'snapshot' })
  return {
    forget: pluginId => bridge.widgetRequest({ type: 'forget', pluginId }),
    sync: specs => bridge.widgetRequest({ type: 'sync', specs }),
    report: status => bridge.widgetRequest({ type: 'status', status }),
    command: (key, action) => bridge.widgetRequest({ type: 'command', key, action }),
    subscribe(notify) { listeners.add(notify); return () => { listeners.delete(notify) } },
    snapshot: () => windows
  }
}
