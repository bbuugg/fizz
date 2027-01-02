/** 插件命令面板适配器：静态树只读清单，动态查询仍走既有鉴权 JSON RPC 通道。 */
import type { AgentApi } from '@fizz/agent-client/api'
import { parsePaletteResult, type PaletteItem, type PaletteResultItem, type PluginPaletteProviderView } from '@fizz/plugin/plugin-palette'
import { localizePluginText } from './plugin-i18n'
import { paletteProviderKey } from './plugin-palette'
import type { PaletteProvider } from './palette-data'

export function localizePaletteProvider(view: PluginPaletteProviderView, locale: 'zh' | 'en'): PluginPaletteProviderView {
  const tr = (key: string, fallback: string) => localizePluginText(view.pluginI18n, locale, `palette.${view.id}.${key}`, fallback)
  const items = (nodes: PaletteItem[], parent: string[]): PaletteItem[] => nodes.map(node => {
    const path = [...parent, node.id]
    const key = `item.${path.join('/')}`
    return { ...node, title: tr(`${key}.title`, node.title),
      ...(node.description ? { description: tr(`${key}.description`, node.description) } : {}),
      ...(node.children ? { children: items(node.children, path) } : {}) }
  })
  const pluginName = localizePluginText(view.pluginI18n, locale, 'name', view.pluginName)
  return { ...view, pluginName, keywords: [pluginName, ...(view.keywords ?? [])], title: tr('title', view.title), ...(view.description ? { description: tr('description', view.description) } : {}),
    ...(view.items ? { items: items(view.items, []) } : {}) }
}
export function pluginPaletteProvider(view: PluginPaletteProviderView, api: AgentApi | null, workspaceId: string | undefined,
  execute: (view: PluginPaletteProviderView, item: PaletteResultItem) => Promise<void>): PaletteProvider {
  return { key: paletteProviderKey(view), definition: view, context: api, contextKey: JSON.stringify([workspaceId, view.revision]),
    sourceLabel: view.pluginName === view.title ? view.title : `${view.pluginName} · ${view.title}`,
    ...(view.rpc ? { load: async query => {
      if (!api) throw new Error('未连接服务端')
      const response = await api.pluginRpc({ pluginId: view.pluginId, method: view.rpc!, workspaceId, payload: query, paletteSearch: true })
      if (!response?.ok) throw new Error('命令面板查询失败')
      return parsePaletteResult(response.data, query)
    } } : {}),
    execute: item => execute(view, item) }
}
