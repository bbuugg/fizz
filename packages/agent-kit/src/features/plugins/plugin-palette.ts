/** 插件模块与安全适配：只接收声明 / 鉴权 RPC，不开放宿主 React 页面注入。 */
import { useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { getLanguage } from '@fizz/i18n'
import type { PaletteResultItem, PluginPaletteProviderView } from '@fizz/plugin/plugin-palette'
import { useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { AgentPaletteContext, AgentPaletteModule } from '@fizz/agent-kit/shared/lib/agent-palette'
import type { PaletteRegistry } from '@fizz/agent-kit/shared/lib/palette-modules'
import { getPluginPaletteProviders, usePluginPaletteProviders, paletteProviderKey } from '@fizz/agent-kit/shared/lib/plugin-palette'
import { localizePaletteProvider, pluginPaletteProvider } from '@fizz/agent-kit/shared/lib/palette-plugin-provider'
import { paletteItemKey } from '@fizz/agent-kit/shared/lib/palette-data'
import { getPluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { openPluginTab } from '@fizz/agent-kit/shared/lib/tool-tabs'

type PluginContext = Pick<AgentPaletteContext, 'app'> & {
  registry: PaletteRegistry<AgentPaletteContext>
  onOpenChange: (open: boolean) => void
  /** 可选：由宿主接管插件条目执行（桌面悬浮面板把它转发给主窗口执行） */
  executePluginItem?: (view: PluginPaletteProviderView, item: PaletteResultItem) => Promise<void>
}
/** 动态数据与稳定模块声明分离，不随 token 流反复注册。 */
export function usePluginPaletteContext(context: PluginContext): Pick<AgentPaletteContext, 'pluginProviders' | 'executePluginItem'> {
  const t = useT()
  const registered = usePluginPaletteProviders()
  const locale = getLanguage() === 'en' ? 'en' : 'zh'
  const pluginProviders = useMemo(() => registered.map(provider => localizePaletteProvider(provider, locale)), [registered, locale])
  const confirm = useConfirm()
  const latest = useRef(context)
  latest.current = context
  const executing = useRef(new Set<string>())
  const disposed = useRef(false)
  useEffect(() => { disposed.current = false; return () => { disposed.current = true } }, [])
  const runPluginItem = async (view: PluginPaletteProviderView, item: PaletteResultItem): Promise<void> => {
    const key = paletteItemKey(paletteProviderKey(view), item.path)
    if (executing.current.has(key)) return
    executing.current.add(key)
    const origin = latest.current.app
    const registry = latest.current.registry
    const owner = registry.getSnapshot().find(module => module.id === 'plugins')?.token
    const available = () => !disposed.current && latest.current.registry === registry && !!owner && registry.getSnapshot().some(module => module.token === owner) &&
      getPluginPaletteProviders().some(provider => provider.pluginId === view.pluginId && provider.id === view.id && provider.revision === view.revision)
    try {
      if (!available()) throw new Error(t('该命令模块已停用或移除'))
      const action = item.action
      if (!action) return
      latest.current.onOpenChange(false)
      if (action.type === 'surface') {
        // `subpage` 面是带参打开的子页（命令面板 action 自己就带 params），和 `tab` 一样允许；
        // 其余常驻面（sidebar / statusBar / settings / overlay …）不能开成标签页。
        const surface = getPluginSurfaces().find(surface => surface.pluginId === view.pluginId && surface.id === action.surfaceId && (!surface.placement || surface.placement === 'tab' || surface.placement === 'subpage'))
        if (!surface) throw new Error(t('该命令模块已停用或移除'))
        openPluginTab({ pluginId: view.pluginId, surfaceId: surface.id, label: item.title, params: action.params })
        return
      }
      if (!origin.api) throw new Error(t('未连接服务端'))
      if (origin.permissionMode === 'readonly') throw new Error(t('只读模式下不能执行此命令'))
      if (!(await confirm({ title: t('执行插件命令'), description: action.confirm ?? `${view.pluginName} · ${item.title}`, confirmLabel: t('执行') }))) return
      const app = latest.current.app
      if (!available()) throw new Error(t('该命令模块已停用或移除'))
      if (app.sessionId !== origin.sessionId || app.activeWorkspaceId !== origin.activeWorkspaceId || app.api !== origin.api) throw new Error(t('当前上下文已变化，请重新执行命令'))
      if (app.permissionMode === 'readonly') throw new Error(t('只读模式下不能执行此命令'))
      const response = await origin.api.pluginRpc({ pluginId: view.pluginId, method: action.method, payload: action.payload,
        ...(origin.activeWorkspaceId ? { workspaceId: origin.activeWorkspaceId } : {}) })
      if (!response?.ok) throw new Error(t('命令执行失败'))
      toast.success(t('命令已执行'))
    } catch (error) { toast.error(error instanceof Error ? error.message : t('命令执行失败')) }
    finally { executing.current.delete(key) }
  }
  return {
    pluginProviders,
    executePluginItem: (view, item) => {
      const delegate = latest.current.executePluginItem
      return delegate ? delegate(view, item) : runPluginItem(view, item)
    }
  }
}
export const pluginPaletteModule: AgentPaletteModule = {
  id: 'plugins',
  order: 100,
  resolve({ app, pluginProviders, executePluginItem }) {
    return { providers: pluginProviders.map(view => pluginPaletteProvider(view, app.api, app.activeWorkspaceId ?? undefined, executePluginItem)) }
  },
}
