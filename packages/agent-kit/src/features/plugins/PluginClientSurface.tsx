'use client'

/**
 * 插件界面的一屏（插件前端半，`plugin.json` 的 `client.surfaces` 声明）。
 *
 * ## 为什么需要一层 ErrorBoundary
 *
 * 这些界面是**别人的代码**（插件自带的 bundle），在浏览器里和主界面同一个 React 树里跑。
 * 它抛一个错 / 引用一个不存在的 hook，React 会把整棵树卸载 —— 用户看到的是白屏。
 * 所以：每次 `render` 外面包一层 boundary，崩了只显示这一屏的错误 + 重试按钮。
 *
 * ## 顶栏
 *
 * 这块屏幕全归插件：它自己画头、自己放按钮。宿主只保留「刷新 / 重试」这种插件不该管
 * 的东西（出错时才出现）。
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Puzzle, RotateCw } from 'lucide-react'
import { toast } from 'sonner'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { AppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import {
  createPluginTranslator,
  localizePluginSettings,
  localizePluginText
} from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { openPluginTab, setToolTabTitle } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { registerTabCloseGuard } from '@fizz/agent-kit/shared/lib/tab-close'
import { clearTabDecoration, setTabDecoration } from '@fizz/agent-kit/shared/lib/tab-decorations'
import {
  activePluginView,
  isPluginViewStackMode,
  pushPluginView,
  registerPluginViewCloseGuard,
  setPluginViewTitle
} from '@fizz/agent-kit/shared/lib/plugin-view-stack'
import { initStateClient, subscribeServerEvent } from '@fizz/agent-kit/shared/lib/state-ws'
import {
  getPluginSurfaces,
  refreshPluginSurfaces,
  usePluginSurfaces
} from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { openPluginSidePanelViaBridge } from '@fizz/agent-kit/shared/lib/plugin-side-panel-bridge'
import { useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { refreshSpeechProviders } from '@fizz/agent-kit/shared/lib/speech-status'
import { refreshTtsProviders } from '@fizz/agent-kit/shared/lib/tts-status'
import { getZmodemBridge, openPluginSocket } from '@fizz/agent-client/web-host'
import type { PluginsResponse } from '@fizz/agent-client/api'
import type { PluginSettingValue } from '@fizz/plugin'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Spinner } from '@fizz/ui/spinner'
import { openPluginSettingsPage } from '@fizz/agent-kit/features/plugins/plugin-settings-opener'
import { PluginSettingsForm } from '@fizz/agent-kit/shared/components/PluginsPanel'
import { PluginSettingsFieldProvider, SettingsBridgeField } from './PluginSettingsField'
import { notifyPluginSettingsSaved } from '@fizz/agent-kit/shared/lib/plugin-settings-replace'
import { openConversationTab } from '@fizz/agent-kit/features/chat/conversation-tabs'
import {
  loadPluginClient,
  unloadPluginClient,
  type PluginClientModule,
  type PluginClientRenderContext,
  type PluginPanelActionItem
} from '@fizz/agent-kit/features/plugins/plugin-client'
import {
  clearPluginPanelActions,
  pluginPanelActionsKey,
  setPluginPanelActions
} from '@fizz/agent-kit/features/plugins/plugin-panel-actions'

type SurfaceParams = Record<string, string | number | boolean>

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * 插件界面的错误边界。
 *
 * `key` 由调用方带上（`pluginId:clientRev:surfaceId`）—— 换插件 / 换版本 / 换面时
 * 整个 boundary 重建，否则 React 会记住上一次的 `hasError`，界面永远停在错误页。
 */
class PluginSurfaceBoundary extends React.Component<
  {
    children: React.ReactNode
    /** 标题 / 重试按钮的文案：class 组件调不了 hook，由调用方用 `tr()` 传进来 */
    title: string
    retryLabel: string
    onError: (error: Error) => void
  },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error): void {
    // 交给调用方落一行日志：插件崩了要能说清是哪一屏
    this.props.onError(error)
  }

  render(): React.ReactNode {
    const error = this.state.error
    if (!error) return this.props.children
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertTriangle className="size-6 text-destructive" />
        <p className="text-sm text-foreground">{this.props.title}</p>
        <p className="max-w-md break-words text-xs text-muted-foreground">{messageOf(error)}</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => this.setState({ error: null })}
          className="gap-1.5"
        >
          <RotateCw className="size-3.5" />
          {this.props.retryLabel}
        </Button>
      </div>
    )
  }
}

/** 通用插件设置弹窗：渲染当前插件声明的设置项（任意插件可用，不写死具体插件） */
function PluginSettingsDialog({
  open,
  onOpenChange,
  pluginId,
  app,
  apiRef
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pluginId: string
  app: AgentApp
  apiRef: { current: AgentApp['api'] }
}) {
  const tr = useT()
  const language = useLanguage()
  const [data, setData] = useState<PluginsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const api = apiRef.current
    if (!api) return
    setLoading(true)
    setError(null)
    try {
      setData(await api.listGlobalPlugins())
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setLoading(false)
    }
  }, [apiRef])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const save = useCallback(
    async (patch: Record<string, PluginSettingValue | null>) => {
      const api = apiRef.current
      if (!api) throw new Error(tr('未连接服务端'))
      await api.savePluginConfig(pluginId, patch)
      await load()
      refreshPluginSurfaces(app)
      await refreshSpeechProviders(true)
      await refreshTtsProviders(true)
    },
    [apiRef, pluginId, load, app, tr]
  )

  const descriptor = data?.plugins.find((item) => item.id === pluginId)
  const settings = data?.ui[pluginId]?.settings ?? descriptor?.manifest.settings ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b border-border/60 px-4 pt-4 pb-3 pr-12">
          <DialogTitle>
            {descriptor
              ? localizePluginText(descriptor.manifest.i18n, language, 'name', descriptor.name)
              : tr('插件设置')}
          </DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && !data ? (
            <div className="flex items-center justify-center py-10">
              <Spinner className="size-4 text-muted-foreground" />
            </div>
          ) : error ? (
            <div className="flex flex-col items-start gap-3 py-4">
              <p className="text-sm text-muted-foreground">{error}</p>
              <Button size="sm" variant="outline" onClick={() => void load()}>
                {tr('重试')}
              </Button>
            </div>
          ) : settings.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">{tr('该插件没有可配置的设置项')}</p>
          ) : (
            <PluginSettingsForm
              settings={localizePluginSettings(settings, descriptor?.manifest.i18n, language)}
              onSave={save}
              pluginId={pluginId}
              api={apiRef.current}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function PluginClientSurface({
  app,
  pluginId,
  kind,
  id,
  params,
  clientRev,
  tabKey,
  viewEntryId,
  onTitleChange,
  hostPanelKey,
  conversationId,
  inline,
  OverlayWidget,
  agentStatus,
  widget,
  onWidgetState,
  className
}: {
  app: AgentApp
  pluginId: string
  kind: 'view'
  id: string
  params?: SurfaceParams
  /** 界面清单带来的版本指纹（缺省时每次挂载都重新拉，安全但没有缓存收益） */
  clientRev?: string
  /** 当前标签 key（标题更新 / 关闭守卫用；侧栏面没有） */
  tabKey?: string
  /** 手机版插件视图栈里这一页的栈条目 id；普通标签面 / 侧栏面不传 */
  viewEntryId?: number
  /** 非主区域标签（如 SidePanel 标签）承载时：`ctx.setTitle` 改由它回写标题，不传 tabKey */
  onTitleChange?: (label: string) => void
  /** 当前面若宿主在某个对话的 SidePanel 里：它所属对话的标签 key，供 `ctx.openView` 落到同一 SidePanel */
  hostPanelKey?: string
  /** 当前活动会话 id（composer 槽位随会话渲染时传入） */
  conversationId?: string
  /** 行内槽位模式（输入框上方）：不占整高、加载中不显示大 spinner、不加外层 overflow 容器 */
  inline?: boolean
  OverlayWidget?: PluginClientRenderContext['OverlayWidget']
  agentStatus?: PluginClientRenderContext['agentStatus']
  widget?: PluginClientRenderContext['widget']
  onWidgetState?: (state: 'ready' | 'failed') => void
  className?: string
}) {
  const [module, setModule] = useState<PluginClientModule | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (error) onWidgetState?.('failed')
    else if (module) onWidgetState?.('ready')
  }, [module, error, onWidgetState])
  const [attempt, setAttempt] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const appContext = useContext(AppContext)
  const surfaces = usePluginSurfaces(app)
  const currentSurface = surfaces.find(surface => surface.pluginId === pluginId && surface.id === id)
  const settingsSurface = currentSurface?.placement === 'settings' ? currentSurface : undefined
  const isSettingsSurface = Boolean(settingsSurface)
  const canEditSettings = isSettingsSurface || currentSurface?.placement === 'statusBar'
  const workspaceId = app.activeWorkspaceId ?? undefined
  const confirm = useConfirm()
  const tr = useT()
  const language = useLanguage()
  /** 插件自己的翻译器：词典来自 bundle 导出的 messages，只查本插件词条 */
  const pluginI18n = useMemo(() => {
    const t = createPluginTranslator(module?.messages, language)
    return { language, t }
  }, [module?.messages, language])

  /*
   * `app.api` **每次渲染都是新对象**（`agentAppFrom` 里 `getApi()` 现造），绝不能进
   * effect 的依赖数组 —— 流式输出期间每来一个 token 就重渲染，effect 每帧重跑，
   * 等于每个 token 拉一次 bundle 源码。这里只依赖「连上了没有」这个布尔值，
   * 真正要用的 api 从 ref 现取。
   */
  const api = app.api
  const apiRef = useRef(api)
  apiRef.current = api
  const appRef = useRef(app)
  appRef.current = app
  const connected = Boolean(api)

  useEffect(() => {
    if (!connected) return
    let cancelled = false
    setError(null)
    setModule(null)
    void loadPluginClient({
      pluginId,
      rev: clientRev ?? String(attempt),
      fetchCode: async () => {
        const current = apiRef.current
        if (!current) throw new Error(tr('还没连上服务端'))
        return await current.loadPluginClient(pluginId)
      },
      fetchChunk: async (file, rev) => {
        const current = apiRef.current
        if (!current) throw new Error(tr('还没连上服务端'))
        return await current.loadPluginClientChunk(pluginId, file, rev)
      }
    })
      .then((loaded) => {
        if (!cancelled) setModule(loaded)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err))
      })
    return () => {
      cancelled = true
    }
  }, [connected, pluginId, workspaceId, clientRev, attempt])

  /** 自定义设置面读取 / 保存插件设置项；走与设置页相同的接口与校验链路 */
  const pluginSettings = useMemo(
    () => ({
      load: async () => {
        const current = apiRef.current
        if (!current) throw new Error(tr('还没连上服务端'))
        const data = await current.listGlobalPlugins()
        return data.ui[pluginId]?.settings ?? []
      },
      save: async (patch: Record<string, unknown>) => {
        const current = apiRef.current
        if (!current) throw new Error(tr('还没连上服务端'))
        await current.savePluginConfig(
          pluginId,
          patch as Record<string, PluginSettingValue | null>
        )
        notifyPluginSettingsSaved(pluginId)
        refreshPluginSurfaces(appRef.current)
      },
      Field: SettingsBridgeField
    }),
    [pluginId, tr]
  )

  /** 插件调服务端半的方法：`ctx.rpc('list')` */
  const rpc = useCallback(
    async <T,>(method: string, payload?: unknown, options?: { workspaceId?: string }): Promise<T> => {
      const current = apiRef.current
      if (!current) throw new Error(tr('还没连上服务端'))
      const targetWorkspaceId = options?.workspaceId ?? workspaceId
      const result = await current.pluginRpc({
        pluginId,
        method,
        ...(payload === undefined ? {} : { payload }),
        ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {})
      })
      if (!result.ok) {
        throw new Error(result.error || tr('插件方法「{method}」调用失败', { method }))
      }
      return result.data as T
    },
    [pluginId, workspaceId, tr]
  )

  const notify = useMemo(
    () => ({
      loading: (message: string) => toast.loading(message, { duration: Infinity }),
      dismiss: (id: string | number) => { toast.dismiss(id) },
      success: (message: string) => toast.success(message),
      error: (message: string) => toast.error(message),
      info: (message: string) => toast.info(message),
      warning: (message: string) => toast.warning(message)
    }),
    []
  )

  /**
   * 插件请求打开一页。
   *
   * - 桌面 / web（多标签）：走 `openPluginTab`，同一个面 + 同一份 params 只聚焦已有标签；
   * - 手机版（视图栈开启）：在**当前插件标签内部**压入一页，上一页常驻挂载隐藏，
   *   返回时逐级 pop，不会因为单标签替换把根页面摘掉。
   *
   * 侧栏面没有 tabKey（不是主区域标签页），照旧开插件新标签。
   * 目标面声明了 `placement: 'sidePanel'` 时改开到对话右侧 SidePanel（优先当前宿主所在 SidePanel）。
   */
  const openView = useCallback(
    (req: Parameters<PluginClientRenderContext['openView']>[0]) => {
      const targetSurface = getPluginSurfaces().find(
        (s) => s.pluginId === pluginId && s.kind === 'view' && s.id === req.surfaceId
      )
      const localizedTitle = targetSurface
        ? localizePluginText(
            targetSurface.pluginI18n,
            language,
            `surface.${targetSurface.id}.title`,
            targetSurface.title
          )
        : ''
      // 常驻面不能再开成标签页，否则会重复创建播放器等长生命周期实例。
      if (targetSurface?.placement === 'statusBar' || targetSurface?.placement === 'overlay' || targetSurface?.placement === 'desktop-widget') return
      if (targetSurface?.placement === 'settings') {
        openPluginSettingsPage(pluginId, localizePluginText(targetSurface.pluginI18n, language, 'name', targetSurface.pluginName))
        return
      }
      if (targetSurface?.placement === 'sidePanel') {
        const sideLabel = req.label?.trim() || localizedTitle || tr('插件')
        const opened = openPluginSidePanelViaBridge({
          panelKey: hostPanelKey ?? null,
          pluginId,
          surfaceId: req.surfaceId,
          label: sideLabel,
          title: req.title?.trim() || sideLabel,
          ...(req.params ? { params: req.params } : {}),
          ...(targetSurface.icon || targetSurface.pluginIcon
            ? { icon: (targetSurface.icon || targetSurface.pluginIcon) as string }
            : {})
        })
        if (!opened) notify.info(tr('没有可用的对话面板'))
        return
      }
      const label = req.label?.trim() || localizedTitle || tr('插件')
      const title = req.title?.trim() || req.label?.trim() || localizedTitle || tr('插件界面')
      if (tabKey && isPluginViewStackMode()) {
        pushPluginView(tabKey, {
          pluginId,
          surfaceId: req.surfaceId,
          ...(req.params ? { params: req.params } : {}),
          label,
          title
        })
        return
      }
      openPluginTab({
        pluginId,
        surfaceId: req.surfaceId,
        ...(req.params ? { params: req.params } : {}),
        label,
        title
      })
    },
    [pluginId, tabKey, hostPanelKey, language, notify, tr]
  )

  /** 关闭 / 刷新守卫由插件注册；tabKey 变了要重新挂登记 */
  const closeGuardRef = useRef<(() => boolean | Promise<boolean>) | null>(null)
  useEffect(() => {
    if (!tabKey) return
    // 视图栈模式下多页共用一个标签 key：按栈条目单独登记，由 PluginTabContent 统一向
    // 当前栈内各页询问；否则后挂载的隐藏页会把顶页守卫覆盖掉。
    if (viewEntryId !== undefined) {
      return registerPluginViewCloseGuard(viewEntryId, () => closeGuardRef.current)
    }
    return registerTabCloseGuard(tabKey, {
      beforeClose: async () => {
        const guard = closeGuardRef.current
        if (!guard) return 'close'
        try {
          return (await guard()) ? 'close' : 'cancel'
        } catch {
          return 'cancel'
        }
      },
      beforeReload: async () => {
        const guard = closeGuardRef.current
        if (!guard) return 'reload'
        try {
          return (await guard()) ? 'reload' : 'cancel'
        } catch {
          return 'cancel'
        }
      }
    })
  }, [tabKey, viewEntryId])

  const setTitle = useCallback(
    (label: string) => {
      if (onTitleChange) {
        onTitleChange(label)
        return
      }
      if (!tabKey) return
      if (viewEntryId !== undefined) {
        setPluginViewTitle(tabKey, viewEntryId, label)
        if (activePluginView(tabKey)?.id === viewEntryId) setToolTabTitle(tabKey, label)
        return
      }
      setToolTabTitle(tabKey, label)
    },
    [onTitleChange, tabKey, viewEntryId]
  )

  const setCloseGuard = useCallback((guard: (() => boolean | Promise<boolean>) | null) => {
    closeGuardRef.current = guard
  }, [])

  const openSocket = useCallback(
    (query?: string) => {
      const parts = [query?.trim() ?? '']
      if (workspaceId) parts.push(`workspaceId=${encodeURIComponent(workspaceId)}`)
      const qs = parts.filter(Boolean).join('&')
      return openPluginSocket(pluginId, qs || undefined)
    },
    [pluginId, workspaceId]
  )

  const subscribe = useCallback(
    (event: string, handler: (data: unknown) => void) => {
      initStateClient()
      return subscribeServerEvent((serverEvent) => {
        if (
          serverEvent.type === 'plugin-event' &&
          serverEvent.pluginId === pluginId &&
          serverEvent.event === event
        ) {
          handler(serverEvent.data)
        }
      })
    },
    [pluginId]
  )

  const pickFiles = useCallback(async () => {
    const bridge = getZmodemBridge()
    const picked = await bridge.pickFiles()
    return picked.map((file) => ({ name: file.name, size: file.size, data: file.data }))
  }, [])

  const saveFile = useCallback(async (defaultName: string, data: Uint8Array) => {
    const bridge = getZmodemBridge()
    const target = await bridge.askSavePath(defaultName)
    if (!target) return null
    return await bridge.saveFileTo(target, data)
  }, [])

  /** 打开任意会话（优先走 AppContext 的 canonical 打开路径，负责切工作区与标签） */
  const openConversation = useCallback(
    (conversationId: string, targetWorkspaceId?: string) => {
      if (typeof conversationId !== 'string' || !conversationId.trim()) return
      if (appContext) {
        appContext.openConversation(conversationId, targetWorkspaceId)
      } else {
        openConversationTab(conversationId)
      }
    },
    [appContext]
  )

  const openPluginSettings = useCallback(() => {
    const panel = getPluginSurfaces().find((s) => s.pluginId === pluginId && s.placement === 'settings')
    if (panel) {
      openPluginSettingsPage(pluginId, localizePluginText(panel.pluginI18n, language, 'name', panel.pluginName))
    } else {
      setSettingsOpen(true)
    }
  }, [pluginId, language])

  /** 更新当前标签图标（走标签装饰登记表；没有标签 key 的侧栏面 / 视图栈页为空操作） */
  const setTabIcon = useCallback(
    (icon: React.ReactNode | null) => {
      if (!tabKey) return
      if (icon === null || icon === undefined) clearTabDecoration(tabKey)
      else setTabDecoration(tabKey, { icon })
    },
    [tabKey]
  )

  // 插件面卸载 / 标签关掉后回收装饰，避免登记表里留死条目
  useEffect(() => {
    if (!tabKey) return
    return () => clearTabDecoration(tabKey)
  }, [tabKey])

  /** 插件登记的面板操作菜单项：按标签 + 视图栈条目存，卸载 / 换条目时回收 */
  const panelActionsKey = tabKey ? pluginPanelActionsKey(tabKey, viewEntryId) : null
  const setPanelActions = useCallback(
    (items: PluginPanelActionItem[] | null) => {
      if (!panelActionsKey) return
      if (!items || items.length === 0) clearPluginPanelActions(panelActionsKey)
      else setPluginPanelActions(panelActionsKey, items)
    },
    [panelActionsKey]
  )
  useEffect(() => {
    if (!panelActionsKey) return
    return () => clearPluginPanelActions(panelActionsKey)
  }, [panelActionsKey])

  const activeWorkspaceId = app.activeWorkspaceId
  const fetchWorkspaceFileUrl = useCallback(
    async (path: string, targetWorkspaceId?: string): Promise<string> => {
      const current = apiRef.current
      if (!current) throw new Error(tr('还没连上服务端'))
      const wsId = targetWorkspaceId || activeWorkspaceId
      if (!wsId) throw new Error(tr('没有可用的工作区'))
      return await current.fetchWorkspaceMedia(wsId, path)
    },
    [activeWorkspaceId, tr]
  )

  const context = useMemo<PluginClientRenderContext>(
    () => ({
      pluginId,
      surfaceId: id,
      ...(OverlayWidget ? { OverlayWidget } : {}),
      ...(widget ? { widget } : {}),
      ...(agentStatus ? { agentStatus } : {}),
      kind,
      i18n: pluginI18n,
      t: pluginI18n.t,
      ...(params ? { params } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      ...(conversationId ? { conversationId } : {}),
      confirm,
      openView,
      rpc,
      fetchWorkspaceFileUrl,
      notify,
      openSocket,
      subscribe,
      setTitle,
      setTabIcon,
      setPanelActions,
      setCloseGuard,
      pickFiles,
      saveFile,
      openConversation,
      openPluginSettings,
      ...(canEditSettings ? { pluginSettings } : {})
    }),
    [
      pluginId,
      id,
      kind,
      OverlayWidget,
      widget,
      agentStatus,
      pluginI18n,
      params,
      workspaceId,
      conversationId,
      confirm,
      openView,
      rpc,
      fetchWorkspaceFileUrl,
      notify,
      openSocket,
      subscribe,
      setTitle,
      setTabIcon,
      setPanelActions,
      setCloseGuard,
      pickFiles,
      saveFile,
      openConversation,
      openPluginSettings,
      pluginSettings,
      canEditSettings
    ]
  )

  const retry = useCallback(() => {
    // 重试 = 丢掉这个插件的模块缓存再加载一次：多半是作者刚改完 bundle
    unloadPluginClient(pluginId)
    setAttempt((value) => value + 1)
  }, [pluginId])

  if (error) {
    if (inline) return null
    return (
      <div className={cn('flex h-full flex-col items-center justify-center gap-3 p-6', className)}>
        <AlertTriangle className="size-6 text-destructive" />
        <p className="text-sm text-foreground">{tr('插件界面加载失败')}</p>
        <p className="max-w-md break-words text-xs text-muted-foreground">{error}</p>
        <Button size="sm" variant="outline" onClick={retry} className="gap-1.5">
          <RotateCw className="size-3.5" />
          {tr('重试')}
        </Button>
      </div>
    )
  }

  if (!module) {
    if (inline) return null
    const surface = surfaces.find(
      (item) => item.pluginId === pluginId && item.kind === kind && item.id === id
    )
    const iconSrc = surface?.icon || surface?.pluginIcon
    const pluginName = surface?.pluginName?.trim()
    return (
      // 首屏加载占位：图标在上，插件名紧跟图标下方，三个点在最下方依次亮起
      <div className={cn('flex h-full flex-col items-center justify-center gap-3 px-6 text-center', className)}>
        {iconSrc ? (
          <img src={iconSrc} alt="" aria-hidden className="size-12 shrink-0 object-contain" />
        ) : (
          <Puzzle className="size-12 shrink-0 text-muted-foreground" />
        )}
        {pluginName ? (
          <div className="max-w-full truncate text-sm font-medium text-foreground">{pluginName}</div>
        ) : null}
        <div
          role="status"
          aria-label={tr('加载中…')}
          className="flex items-center gap-1 text-muted-foreground"
        >
          <span className="size-1 animate-pulse rounded-full bg-current" />
          <span
            className="size-1 animate-pulse rounded-full bg-current"
            style={{ animationDelay: '0.2s' }}
          />
          <span
            className="size-1 animate-pulse rounded-full bg-current"
            style={{ animationDelay: '0.4s' }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className={cn(inline ? 'min-w-0' : 'h-full min-h-0 overflow-hidden', className)}>
      <PluginSurfaceBoundary
        key={`${pluginId}:${clientRev ?? attempt}:${id}`}
        title={tr('插件界面崩了')}
        retryLabel={tr('重试')}
        onError={(err) => {
          console.error(`[plugin ${pluginId}] ${kind}/${id} 渲染失败`, err)
          onWidgetState?.('failed')
        }}
      >
        <PluginSettingsFieldProvider
          app={app}
          pluginId={pluginId}
          manifestI18n={settingsSurface?.pluginI18n}
          enabled={isSettingsSurface}
        >
          {module.render(id, context)}
        </PluginSettingsFieldProvider>
      </PluginSurfaceBoundary>
      <PluginSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        pluginId={pluginId}
        app={app}
        apiRef={apiRef}
      />
    </div>
  )
}
