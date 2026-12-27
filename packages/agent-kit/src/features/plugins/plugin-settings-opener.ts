/**
 * 「跳到某个插件的设置详情页」的导航桥（前端纯模块，不碰 React）。
 *
 * - **web / desktop 默认实现**：开主区域「设置」标签并落到 `plugins` 的 `plugin` 子页（`tool-tabs`）。
 * - **手机版覆盖实现**：由 `apps/mobile` 的 `app-shell.tsx` 在挂载时通过
 *   `registerPluginSettingsOpener` 覆盖成往手机设置页栈压一页 `subpage: 'plugin'`，
 *   返回时自然回到原来的插件标签。
 *
 * 同时提供按插件拉取「是否有设置项 + 本地化名称」的缓存读取，供插件标签决定是否
 * 在面板快捷菜单里登记「设置」项（同一次运行里多个标签共用一次请求，不刷屏）。
 */
import type { AgentApi } from '@fizz/agent-client/api'
import type { PluginMessages } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { openPluginSettingsTab } from '@fizz/agent-kit/shared/lib/tool-tabs'

export interface PluginSettingsEntryMeta {
  pluginId: string
  hasSettings: boolean
  name: string
  i18n?: PluginMessages
}

type OpenerHandler = (target: { pluginId: string; title: string }) => void

const defaultOpener: OpenerHandler = ({ pluginId, title }) => {
  openPluginSettingsTab(pluginId, title)
}

let currentOpener: OpenerHandler = defaultOpener

/** 宿主覆盖默认跳转方式；返回恢复函数（只恢复自己这一次登记） */
export function registerPluginSettingsOpener(fn: OpenerHandler): () => void {
  currentOpener = fn
  return () => {
    if (currentOpener === fn) currentOpener = defaultOpener
  }
}

/** 跳到指定插件的设置详情页 */
export function openPluginSettingsPage(pluginId: string, title: string): void {
  currentOpener({ pluginId, title })
}

/** 测试用：恢复默认跳转并清掉缓存 */
export function resetPluginSettingsOpenerForTest(): void {
  currentOpener = defaultOpener
  cacheByApi = new WeakMap()
  metaCacheVersion = 0
  metaListeners.clear()
}

type MetaCache = Map<string, PluginSettingsEntryMeta>
let cacheByApi = new WeakMap<object, Promise<MetaCache>>()
let metaCacheVersion = 0
const metaListeners = new Set<() => void>()

/** 插件清单变化后清掉元数据缓存，并通知已挂载的插件标签重新读取 */
export function invalidatePluginSettingsEntryMetaCache(api?: AgentApi): void {
  if (api) cacheByApi.delete(api)
  else cacheByApi = new WeakMap()
  metaCacheVersion += 1
  for (const listener of metaListeners) listener()
}

export function subscribePluginSettingsEntryMeta(listener: () => void): () => void {
  metaListeners.add(listener)
  return () => {
    metaListeners.delete(listener)
  }
}

export function getPluginSettingsEntryMetaVersion(): number {
  return metaCacheVersion
}

function fetchPluginSettingsMeta(api: AgentApi): Promise<MetaCache> {
  const cached = cacheByApi.get(api)
  if (cached) return cached
  const request = api
    .listGlobalPlugins()
    .then((data) => {
      const map: MetaCache = new Map()
      for (const plugin of data.plugins ?? []) {
        const settings = data.ui?.[plugin.id]?.settings ?? plugin.manifest?.settings ?? []
        map.set(plugin.id, {
          pluginId: plugin.id,
          hasSettings: (Array.isArray(settings) && settings.length > 0) ||
            !!plugin.manifest?.client?.surfaces?.some((surface) => surface.placement === 'settings'),
          name: plugin.name,
          ...(plugin.manifest?.i18n ? { i18n: plugin.manifest.i18n } : {})
        })
      }
      return map
    })
    .catch(() => {
      // 瞬时失败不写缓存，下次调用还能重试
      if (cacheByApi.get(api) === request) cacheByApi.delete(api)
      return new Map<string, PluginSettingsEntryMeta>()
    })
  cacheByApi.set(api, request)
  return request
}

/** 读取一个插件的设置项摘要（缓存按 api 实例共享） */
export function fetchPluginSettingsEntryMeta(
  api: AgentApi | null | undefined,
  pluginId: string
): Promise<PluginSettingsEntryMeta | null> {
  if (!api || !pluginId) return Promise.resolve(null)
  return fetchPluginSettingsMeta(api).then((map) => map.get(pluginId) ?? null)
}
