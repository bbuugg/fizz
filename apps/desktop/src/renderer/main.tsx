import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setAgentHost } from '@fizz/agent-client/host'
import { applyThemeClass, bootstrapLanguage, hydrateConnection, resolveTheme } from '@fizz/agent-kit'
import { bootstrapColorTheme } from '@fizz/agent-kit/shared/hooks/useColorTheme'
import { WidgetRoot } from './WidgetRoot'
import { ClientRoot } from './app/client-root'
import { desktopHost } from './host'
import './index.css'

const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 容器')

// store 在模块求值时已创建，注入宿主后补连接，首帧前完成语言和两层主题初始化。
setAgentHost(desktopHost)
hydrateConnection()
applyThemeClass(resolveTheme(desktopHost.loadTheme()))
bootstrapLanguage()
bootstrapColorTheme()

// 顶栏和工作区由 AppShell 统一布局，背景媒体的半透明遮罩也只画一次。
const widgetKey = window.fizzWindow.widgetKey
if (widgetKey) {
  document.documentElement.dataset.fizzWidget = ''
  for (const node of [document.documentElement, document.body, container]) node.style.setProperty('background', 'transparent', 'important')
  window.addEventListener('error', () => window.fizzWindow.widgetRequest({ type: 'failed' }), { once: true })
}
createRoot(container).render(
  <StrictMode>
    {widgetKey ? <WidgetRoot widgetKey={widgetKey} /> : <ClientRoot />}
  </StrictMode>
)
