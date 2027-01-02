/** 安装前按相同 ID 和 semver 识别更新；未知版本不推断成升级，服务端提交时仍须复检。 */
import type { PluginCatalogItem } from '@fizz/plugin'
import type { PluginUpdateTarget } from '@fizz/agent-client/api-contract'
import valid from 'semver/functions/valid'
import gt from 'semver/functions/gt'

export function pluginUpdateVersion(
  preview: { id?: string; version?: string } | null | undefined,
  installed: ReadonlyArray<{ id: string; manifest: { version?: string } }>
): string | undefined {
  if (!preview?.id || !preview.version || !valid(preview.version)) return undefined
  const version = installed.find((plugin) => plugin.id === preview.id)?.manifest.version
  return version && valid(version) && gt(preview.version, version) ? version : undefined
}

export type PluginCatalogUpdate = PluginCatalogItem & { source: PluginUpdateTarget['source']; version: string }

/** 跨目录按 ID 合并；选更高版本，同版本优先随包库，搜索和当前标签不参与判定。 */
export function collectPluginUpdates(
  catalog: readonly PluginCatalogItem[] | null,
  online: readonly PluginCatalogItem[] | null
): PluginCatalogUpdate[] {
  const updates = new Map<string, PluginCatalogUpdate>()
  const append = (items: readonly PluginCatalogItem[] | null, source: PluginUpdateTarget['source']) => {
    for (const item of items ?? []) {
      if (!item.installed || !item.updateAvailable || !item.version || !valid(item.version)) continue
      const previous = updates.get(item.id)
      if (!previous || gt(item.version, previous.version)) updates.set(item.id, { ...item, source, version: item.version })
    }
  }
  append(catalog, 'catalog')
  append(online, 'online')
  return [...updates.values()]
}
