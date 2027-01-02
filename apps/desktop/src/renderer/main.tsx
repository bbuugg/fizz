import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setAgentHost } from '@fizz/agent-client/host'
import { applyThemeClass, bootstrapLanguage, hydrateConnection, resolveTheme } from '@fizz/agent-kit'
import { bootstrapColorTheme } from '@fizz/agent-kit/shared/hooks/useColorTheme'
import { WidgetRoot } from './WidgetRoot'
import { LauncherRoot } from './LauncherRoot'
import { ClientRoot } from './app/client-root'
import { dispatchLauncherCommand } from '@fizz/agent-kit/shared/lib/launcher-command'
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
const isLauncher = window.fizzWindow.launcher === true
if (widgetKey) {
  document.documentElement.dataset.fizzWidget = ''
  for (const node of [document.documentElement, document.body, container]) node.style.setProperty('background', 'transparent', 'important')
  window.addEventListener('error', () => window.fizzWindow.widgetRequest({ type: 'failed' }), { once: true })
} else if (isLauncher) {
  // 悬浮命令面板：透明窗口内的卡片，四周留白直接透出桌面
  document.documentElement.dataset.fizzLauncher = ''
  for (const node of [document.documentElement, document.body, container]) node.style.setProperty('background', 'transparent', 'important')
} else {
  // 主窗口：接收悬浮面板转发来的命令（AppShell 注册了执行器）
  window.fizzWindow.onLauncherCommand((command) => dispatchLauncherCommand(command))
}
createRoot(container).render(
  <StrictMode>
    {isLauncher ? <LauncherRoot /> : widgetKey ? <WidgetRoot widgetKey={widgetKey} /> : <ClientRoot />}
  </StrictMode>
)
