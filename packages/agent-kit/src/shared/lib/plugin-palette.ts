/** 命令面板数据源注册表。完整清单更新即替换，停用 / 卸载没有残留注册。 */
import { useSyncExternalStore } from 'react'
import type { PluginPaletteProviderView } from '@fizz/plugin/plugin-palette'
let providers: readonly PluginPaletteProviderView[] = []
const listeners = new Set<() => void>()
export function setPluginPaletteProviders(next: readonly PluginPaletteProviderView[]): void {
  providers = next
  for (const listener of listeners) listener()
}
export function getPluginPaletteProviders(): readonly PluginPaletteProviderView[] { return providers }
export function usePluginPaletteProviders(): readonly PluginPaletteProviderView[] {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, getPluginPaletteProviders, getPluginPaletteProviders)
}
export function paletteProviderKey(provider: Pick<PluginPaletteProviderView, 'pluginId' | 'id'>): string {
  return JSON.stringify([provider.pluginId, provider.id])
}
