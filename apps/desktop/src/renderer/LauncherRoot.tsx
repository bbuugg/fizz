/**
 * 桌面悬浮命令面板的渲染入口（`--fizz-launcher` 独立窗口）。
 *
 * 这里只渲染 `AgentCommandPalette`：数据来自本窗口自己的 store 连接（只读搜索 / 列表），
 * 会改动主窗口现场的动作（打开会话 / 主机终端 / 新建工作区 / 运行脚本 / 插件命令）
 * 全部经 `window.fizzWindow.launcherCommand` 转给主窗口执行（见主进程 launcher.ts 与
 * AppShell 的 LauncherCommandBridge）。面板使用透明窗口内的普通对话框定位，窗口失焦 /
 * Esc / 选完命令后自动隐藏。
 */
import { useCallback, useEffect, useState } from 'react'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { AppToaster } from '@fizz/agent-kit/shared/components/AppToaster'
import { ConfirmProvider } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { useAgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useShortcuts } from '@fizz/agent-kit/shared/lib/shortcuts'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { setRunScriptDialogOpener } from '@fizz/agent-kit/shared/lib/script-run'
import type { LauncherCommand } from '@fizz/agent-kit/shared/lib/launcher-command'
import { useWorkspaceAddActions } from '@fizz/agent-kit/features/chat/workspace-add-actions'
import { AgentCommandPalette } from '@fizz/agent-kit/shell/AgentCommandPalette'
import { applyThemeClass, resolveTheme } from '@fizz/agent-kit/shared/hooks/useTheme'
import { desktopHost } from './host'

/** 与主窗口一致：主题跨窗口跟随（storage 事件）+ 跟随系统 */
function useLauncherTheme(): 'light' | 'dark' {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => resolveTheme(desktopHost.loadTheme()))
  useEffect(() => {
    const apply = (): void => {
      const next = resolveTheme(desktopHost.loadTheme())
      applyThemeClass(next)
      setTheme((current) => (current === next ? current : next))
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

export function LauncherRoot() {
  const theme = useLauncherTheme()
  // 自己的 store / 连接：只用于展示与搜索（副作用仅限本窗口的缓存）
  const app = useAgentApp()
  // 拉插件清单 → 填充命令面板的插件 Provider 数据源
  usePluginSurfaces(app)
  const shortcuts = useShortcuts()
  const localWorkspaceAdd = useWorkspaceAddActions(app)
  const [open, setOpen] = useState(false)
  /** 每次被唤出 +1 当 CommandPalette 的 key：重挂以清空上次的查询 / 页面栈 */
  const [session, setSession] = useState(0)

  const hide = useCallback((): void => {
    window.fizzWindow.launcherHide()
    setOpen(false)
  }, [])

  const send = useCallback((command: LauncherCommand): void => {
    window.fizzWindow.launcherCommand(command)
  }, [])

  useEffect(() => {
    const show = (): void => {
      setSession((n) => n + 1)
      setOpen(true)
    }
    const off = window.fizzWindow.onLauncherShown(show)
    // 挂载时如果窗口已经被主进程 show 出来（show 早于监听注册），补开一次
    void window.fizzWindow.launcherVisible().then((visible) => {
      if (visible) show()
    })
    return off
  }, [])

  // 「运行脚本」对话框在主窗口里，本窗口只负责把请求转发过去
  useEffect(() => {
    setRunScriptDialogOpener((scriptId) => {
      send({ type: 'run-script', ...(scriptId ? { scriptId } : {}) })
    })
    return () => setRunScriptDialogOpener(null)
  }, [send])

  const workspaceAdd = {
    actions: localWorkspaceAdd.actions,
    onAction: (value: string) => send({ type: 'workspace-action', value }),
    addDirectory: (path: string) => send({ type: 'workspace-add-dir', path }),
    remoteHosts: localWorkspaceAdd.remoteHosts,
    remoteDirSource: localWorkspaceAdd.remoteDirSource,
    addRemoteWorkspace: (hostId: string, path: string) =>
      send({ type: 'workspace-add-remote', hostId, path })
  }

  return (
    <TooltipProvider>
      <ConfirmProvider>
        <AgentCommandPalette
          key={session}
          app={app}
          open={open}
          onOpenChange={(next) => {
            if (next) setOpen(true)
            else hide()
          }}
          onOpenConversation={(conversationId, workspaceId) =>
            send({
              type: 'open-conversation',
              conversationId,
              ...(workspaceId ? { workspaceId } : {})
            })
          }
          onOpenHost={(host) => send({ type: 'open-host', host })}
          workspaceAdd={workspaceAdd}
          shortcuts={shortcuts}
          onExecutePluginItem={async (view, item) => {
            setOpen(false)
            send({ type: 'plugin-item', view, item })
          }}
        />
        <AppToaster theme={theme} />
      </ConfirmProvider>
    </TooltipProvider>
  )
}
