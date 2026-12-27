"use client";

/**
 * 插件界面在主视图区里的**标签页内容**。
 *
 * 插件界面只有前端半一条路：`plugin.json` 的 `client.surfaces` 决定有哪些面，bundle 负责画。
 * 这里只负责「从标签 key 反查是哪个插件的哪个面 + 它是什么参数开的」，再把清单上的
 * `clientRev` 传给 `PluginClientSurface`。
 *
 * ## 手机版：同一个插件标签内维护页内视图栈
 *
 * 手机壳是单标签（没有标签条），`ctx.openView` 如果走桌面那套「开新标签」，单标签
 * 替换会把原页面直接摘掉。开启视图栈后，`PluginClientSurface` 的 `openView` 走
 * `pushPluginView`，这里按栈渲染：非顶层页 `hidden` 保持挂载（保留输入 / 滚动 / 定时器），
 * 返回时逐级 pop；只有栈底返回才由手机壳离开内容屏并关闭插件标签。
 *
 * ⚠️ 内容**常挂载**（非活动标签由内容层 `hidden` 藏而不卸，见 `PanelView` 的说明），
 * 所以别在这里做「切换标签就重来一遍」的事 —— 插件面里的状态留在内存里更好。
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { RefreshCw, Settings } from 'lucide-react'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { getToolTab, setToolTabTitle } from '@fizz/agent-kit/shared/lib/tool-tabs'
import {
  useRegisterPanelActions,
  type PanelActionItem
} from '@fizz/agent-kit/shell/layout/panel-view/panel-actions'
import {
  pluginPanelActionsKey,
  usePluginPanelActions
} from '@fizz/agent-kit/features/plugins/plugin-panel-actions'
import {
  fetchPluginSettingsEntryMeta,
  getPluginSettingsEntryMetaVersion,
  openPluginSettingsPage,
  subscribePluginSettingsEntryMeta,
  type PluginSettingsEntryMeta
} from '@fizz/agent-kit/features/plugins/plugin-settings-opener'
import { registerTabCloseGuard } from '@fizz/agent-kit/shared/lib/tab-close'
import {
  askPluginViewCloseGuards,
  ensurePluginViewStack,
  isPluginViewStackMode,
  usePluginViewStackState
} from '@fizz/agent-kit/shared/lib/plugin-view-stack'
import { PluginClientSurface } from '@fizz/agent-kit/features/plugins/PluginClientSurface'
import { refreshPluginTab } from '@fizz/agent-kit/features/plugins/plugin-tab-refresh'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'

const NO_PANEL_ACTIONS: PanelActionItem[] = []

export function PluginTabContent({ tabKey }: { tabKey: string }) {
  const t = useT()
  const language = useLanguage()
  const { app } = useAppContext()
  const tool = getToolTab(tabKey)
  /*
   * 标签 key 里只有 pluginId / surfaceId；bundle 版本指纹（`clientRev`）在界面清单上，
   * 所以这里查一次传下去 —— 忘了查的后果是改了 client.js 后永远看不到新版本。
   */
  const surfaces = usePluginSurfaces(app)
  const stackEnabled = isPluginViewStackMode()
  const stackRootValid = Boolean(tool?.pluginId && tool.surfaceId)

  // 首次渲染就要有栈底（根页面），不能等 effect 后再空一帧；ensure 幂等且不在渲染期 emit。
  if (stackEnabled && stackRootValid && tool?.pluginId && tool.surfaceId) {
    ensurePluginViewStack(tabKey, {
      pluginId: tool.pluginId,
      surfaceId: tool.surfaceId,
      ...(tool.params ? { params: tool.params } : {}),
      label: tool.label,
      title: tool.title
    })
  }
  const stack = usePluginViewStackState(tabKey)
  const top = stack.active[stack.active.length - 1]

  // 面板快捷菜单（web 标签条右端 / 手机顶栏操作抽屉）：刷新 + 设置直达
  const pluginId = tool?.pluginId ?? null
  const api = app.api
  // `app` 每次渲染都是新对象，不能进面板操作项的 useMemo 依赖（会让菜单每帧重新登记）
  const appRef = useRef(app)
  appRef.current = app
  const [metaState, setMetaState] = useState<{
    id: string
    meta: PluginSettingsEntryMeta | null
  } | null>(null)
  const metaVersion = useSyncExternalStore(
    subscribePluginSettingsEntryMeta,
    getPluginSettingsEntryMetaVersion,
    getPluginSettingsEntryMetaVersion
  )
  useEffect(() => {
    if (!pluginId) return
    let alive = true
    void fetchPluginSettingsEntryMeta(api, pluginId).then((meta) => {
      if (alive) setMetaState({ id: pluginId, meta })
    })
    return () => {
      alive = false
    }
  }, [api, pluginId, metaVersion])

  const meta = metaState && metaState.id === pluginId ? metaState.meta : null
  const hasSettings = Boolean(pluginId && meta?.hasSettings)
  const settingsTitle = meta
    ? localizePluginText(meta.i18n, language, 'name', meta.name) || meta.name
    : (tool?.label ?? '')
  // 插件自己登记的操作项（按当前标签 / 手机视图栈顶页取）与宿主自带的刷新 / 设置合并
  const pluginActions = usePluginPanelActions(
    pluginId ? pluginPanelActionsKey(tabKey, stackEnabled ? top?.id : undefined) : null
  )
  const panelActions = useMemo<PanelActionItem[]>(() => {
    if (!pluginId) return NO_PANEL_ACTIONS
    const items: PanelActionItem[] = [...pluginActions]
    if (pluginActions.length > 0) {
      items.push({ kind: 'separator', id: 'sep:plugin-actions' })
    }
    items.push({
      id: 'plugin-reload',
      label: t('刷新'),
      icon: <RefreshCw />,
      onSelect: () => refreshPluginTab(appRef.current, tabKey)
    })
    if (hasSettings) {
      items.push({
        id: 'plugin-settings',
        label: t('设置'),
        icon: <Settings />,
        onSelect: () => openPluginSettingsPage(pluginId, settingsTitle)
      })
    }
    return items
  }, [hasSettings, pluginActions, pluginId, settingsTitle, t, tabKey])
  useRegisterPanelActions(pluginId ? tabKey : null, panelActions)

  // 栈内多页共用一个标签 key，关闭 / 刷新守卫由这里统一向当前活动栈各页询问。
  useEffect(() => {
    if (!stackEnabled) return
    return registerTabCloseGuard(tabKey, {
      beforeClose: async () =>
        (await askPluginViewCloseGuards(tabKey)) ? 'close' : 'cancel',
      beforeReload: async () =>
        (await askPluginViewCloseGuards(tabKey)) ? 'reload' : 'cancel'
    })
  }, [stackEnabled, tabKey])

  // 压栈 / pop 后把当前栈顶的标题同步回标签元数据（首次挂载保持打开时的原标签名）。
  const syncedTopIdRef = useRef<number | null>(top?.id ?? null)
  useEffect(() => {
    if (!stackEnabled || !top) return
    if (syncedTopIdRef.current === top.id) return
    syncedTopIdRef.current = top.id
    setToolTabTitle(tabKey, top.label)
  }, [stackEnabled, tabKey, top])

  const kind = 'view' as const

  // 登记表里没有它 = 标签与数据不同步（理论上不该发生，见 PanelView 里的同款兜底）
  if (!tool?.pluginId || !tool.surfaceId) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
        {t('这个标签的数据已失效，关闭后重新打开即可。')}
      </div>
    )
  }

  if (stackEnabled) {
    return (
      <div className="relative h-full min-h-0 w-full">
        {stack.rendered.map((entry) => {
          const surface = surfaces.find(
            (item) =>
              item.pluginId === entry.pluginId &&
              item.kind === kind &&
              item.id === entry.surfaceId
          )
          const isTop = entry.id === top?.id
          return (
            <div
              key={entry.id}
              hidden={!isTop || undefined}
              aria-hidden={!isTop || undefined}
              inert={!isTop || undefined}
              className={
                isTop ? 'absolute inset-0 flex min-h-0 flex-col' : 'hidden'
              }
            >
              <PluginClientSurface
                app={app}
                pluginId={entry.pluginId}
                kind={kind}
                id={entry.surfaceId}
                tabKey={tabKey}
                viewEntryId={entry.id}
                {...(surface?.clientRev ? { clientRev: surface.clientRev } : {})}
                // 参数：同一个面可以用它开出多屏（一个连接一页）
                {...(entry.params ? { params: entry.params } : {})}
                className="h-full"
              />
            </div>
          )
        })}
      </div>
    )
  }

  const surface = surfaces.find(
    (item) => item.pluginId === tool.pluginId && item.kind === kind && item.id === tool.surfaceId
  )

  return (
    <PluginClientSurface
      app={app}
      pluginId={tool.pluginId}
      kind={kind}
      id={tool.surfaceId}
      tabKey={tabKey}
      {...(surface?.clientRev ? { clientRev: surface.clientRev } : {})}
      // 参数：同一个面可以用它开出多屏（一个连接一页）
      {...(tool.params ? { params: tool.params } : {})}
      className="h-full"
    />
  )
}
