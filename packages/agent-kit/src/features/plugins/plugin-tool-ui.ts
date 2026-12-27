/**
 * 插件工具渲染扩展的 React 接线：按 `toolPluginId` 按需加载插件前端 bundle，
 * 并订阅注册表变化，让工具卡拿到插件的 `tools[toolName]` 视图。
 *
 * 加载失败 / 插件停用 / 旧历史没有 `toolPluginId` → 返回空视图，界面落回通用工具卡。
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useLanguage } from '@fizz/agent-kit/shared/lib/language'
import {
  getPluginClientRev,
  getPluginSurfaceTargetApp,
  getPluginSurfacesVersion,
  subscribePluginSurfaces
} from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import {
  createPluginToolI18n,
  getPluginToolViewsVersion,
  pluginToolMessagesOf,
  pluginToolViewOf,
  subscribePluginToolViews,
  type PluginToolView
} from '@fizz/agent-kit/shared/lib/plugin-tool-views'
import { getLoadedPluginClientRev, loadPluginClient } from './plugin-client'
import type { PluginClientI18n } from '@fizz/agent-kit/shared/lib/plugin-i18n'

/**
 * 确保某个插件的工具渲染模块已加载（幂等；没有前端 bundle 时静默跳过）。
 *
 * 不缓存「加载失败」：插件停用被卸载后再启用（bundle 的 rev 往往没变）必须还能重新加载；
 * 调用方都在 effect 里、依赖只有插件 id 与清单版本，不会每帧重试。
 */
export function ensurePluginToolClient(pluginId: string): void {
  const rev = getPluginClientRev(pluginId)
  if (!rev) return
  if (getLoadedPluginClientRev(pluginId) === rev) return
  const app = getPluginSurfaceTargetApp()
  const api = app?.api
  if (!api) return
  void loadPluginClient({
    pluginId,
    rev,
    fetchCode: () => api.loadPluginClient(pluginId),
    fetchChunk: (file, rev) => api.loadPluginClientChunk(pluginId, file, rev)
  }).catch(() => {
    // 加载失败：落回通用卡片
  })
}

/** 订阅注册表版本（插件模块加载 / 卸载时触发重渲染） */
export function usePluginToolViewsVersion(): number {
  return useSyncExternalStore(
    subscribePluginToolViews,
    getPluginToolViewsVersion,
    getPluginToolViewsVersion
  )
}

/** 给一批工具 part 里出现的插件 id 预加载前端 bundle（宽表渲染前调用） */
export function useEnsurePluginToolClients(pluginIds: readonly string[]): void {
  const key = pluginIds.join('\u0000')
  const surfacesVersion = useSyncExternalStore(
    subscribePluginSurfaces,
    getPluginSurfacesVersion,
    getPluginSurfacesVersion
  )
  useEffect(() => {
    if (!key) return
    for (const pluginId of key.split('\u0000')) {
      if (pluginId) ensurePluginToolClient(pluginId)
    }
  }, [key, surfacesVersion])
}

export interface PluginToolUiHandle {
  view?: PluginToolView
  i18n: PluginClientI18n
}

/**
 * 取某个工具对应的插件视图（含与当前界面语言同步的 `i18n`）。
 *
 * 不传 `pluginId` / `toolName` 时返回空视图，但 hooks 顺序保持稳定 —— 调用方可以无条件调用。
 */
export function usePluginToolUi(
  pluginId: string | undefined,
  toolName: string | undefined
): PluginToolUiHandle {
  const language = useLanguage()
  const version = usePluginToolViewsVersion()
  const surfacesVersion = useSyncExternalStore(
    subscribePluginSurfaces,
    getPluginSurfacesVersion,
    getPluginSurfacesVersion
  )
  useEffect(() => {
    if (pluginId) ensurePluginToolClient(pluginId)
  }, [pluginId, surfacesVersion])
  return useMemo(() => {
    const view = pluginId && toolName ? pluginToolViewOf(pluginId, toolName) : undefined
    const messages = pluginId ? pluginToolMessagesOf(pluginId) : undefined
    return { ...(view ? { view } : {}), i18n: createPluginToolI18n(messages, language) }
    // version 参与依赖：插件模块加载完成后视图才会出现
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginId, toolName, language, version])
}
