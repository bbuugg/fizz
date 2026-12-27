/** 主机模块独立贡献入口、搜索、分组页面与隧道动作。 */
import { Network, Server } from 'lucide-react'
import { CommandEmpty, CommandInput, CommandList } from '@fizz/ui/command'
import type { AgentPaletteModule } from '@fizz/agent-kit/shared/lib/agent-palette'
import { hostSearchProvider } from '@fizz/agent-kit/shared/lib/palette-builtin-providers'
import { openTunnelTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { HostPaletteList } from './HostPaletteList'

export const hostPaletteModule: AgentPaletteModule = {
  id: 'hosts',
  resolve({ app, t, onOpenHost }, actions) {
    return {
      commands: app.sshHosts.length ? [
        { id: 'list', group: t('主机'), title: t('主机'), icon: <Server aria-hidden="true" />, detail: app.sshHosts.length,
          keywords: ['ssh', 'host', '主机', '远程', 'terminal', '终端'], page: true, execute: () => actions.push('list') },
        { id: 'tunnels', group: t('主机'), title: t('SSH 隧道'), icon: <Network aria-hidden="true" />,
          detail: t('本地 / 远程转发 · SOCKS5'), keywords: ['tunnel', '隧道', '转发', 'forward', 'socks', '代理', 'port'], execute: () => actions.run(() => { openTunnelTab() }) },
      ] : [],
      providers: [hostSearchProvider(app.sshHosts, app.hostGroups ?? [], t('主机'), t('未分组'), host => actions.run(() => onOpenHost(host)))],
      page: id => id === 'list' ? { id, title: t('主机'), description: t('选一台主机，在内容区域打开它的终端'),
        render: props => <>
          <CommandInput leading={props.leading} aria-label={t('搜索主机…')} placeholder={t('搜索主机…')} value={props.query} onValueChange={props.onQueryChange} autoFocus />
          <CommandList ref={props.listRef} className="min-h-0 max-h-[min(24rem,calc(85dvh_-_7rem))] flex-1">
            <CommandEmpty>{t('没有匹配的主机。')}</CommandEmpty>
            <HostPaletteList hosts={app.sshHosts} groups={app.hostGroups} onSelect={host => props.actions.run(() => onOpenHost(host))} />
          </CommandList>
        </>,
      } : undefined,
    }
  },
}
