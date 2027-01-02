/** 主机 / 脚本接入与插件相同的 Provider 搜索协议；仍复用宿主现有执行入口。 */
import type { HostConfig, HostGroup } from '@fizz/workspace/host-types'
import type { ScriptEntry, ScriptGroup } from '@fizz/workspace/script-types'
import type { PaletteItem } from '@fizz/plugin/plugin-palette'
import { hostPaletteFields } from '@fizz/agent-kit/features/hosts/host-format'
import { hostPaletteSections } from '@fizz/agent-kit/features/hosts/host-palette-sections'
import { scriptSections } from '@fizz/agent-kit/features/scripts/script-sections'
import type { PaletteProvider } from './palette-data'

export function hostSearchProvider(hosts: HostConfig[], groups: HostGroup[], title: string, ungrouped: string, open: (host: HostConfig) => void): PaletteProvider {
  return { key: 'builtin:hosts', searchOnly: true,
    itemIcon: item => hosts.find(host => host.id === item.id)?.kind === 'local' ? 'terminal' : 'host',
    definition: { id: 'hosts', title, items: hostPaletteSections(hosts, groups, ungrouped).map(section => ({ id: section.id, title: section.heading, kind: 'page',
      children: section.items.map(host => {
        const fields = hostPaletteFields(host)
        return { id: host.id, title: fields.label, ...(fields.subtitle ? { description: fields.subtitle } : {}), keywords: fields.keywords, kind: 'action', action: { type: 'rpc', method: 'host.open' } }
      }) })) },
    execute: item => { const host = hosts.find(h => h.id === item.id); if (host) open(host) } }
}
export function scriptSearchProvider(scripts: ScriptEntry[], groups: ScriptGroup[], title: string, ungrouped: string, open: (id: string) => void): PaletteProvider {
  const items: PaletteItem[] = scriptSections(scripts, groups, ungrouped).map(section => ({ id: section.id, title: section.heading, kind: 'page',
    children: section.items.map(script => ({ id: script.id, title: script.name, ...(script.description ? { description: script.description } : {}), kind: 'action', action: { type: 'rpc', method: 'script.run' } })) }))
  return { key: 'builtin:scripts', searchOnly: true, itemIcon: () => 'script', definition: { id: 'scripts', title, items }, execute: item => open(item.id) }
}
