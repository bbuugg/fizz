import { useSyncExternalStore } from 'react'
import { Monitor } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Switch } from '@fizz/ui/switch'
import { SettingsGroup, SettingsRow } from '@fizz/ui/settings-navigation'
import type { DesktopWidgets } from '@fizz/agent-client/host'
import type { WidgetAction, WidgetState } from '@fizz/plugin'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'

function InstanceRow({ title, item, copy, resizable, command }: {
  title: string
  item?: WidgetState
  copy: boolean
  resizable: boolean
  command: (action: WidgetAction) => void
}) {
  const tr = useT()
  return (
    <div>
      <SettingsRow
        icon={<Monitor className="size-3.5" />}
        title={title}
        description={item?.failed ? tr('挂件加载失败，重新开启以重试') : tr('在独立窗口显示，下次启动 Fizz 时自动恢复')}
        trailing={<Switch aria-label={title} checked={!!item?.enabled} onCheckedChange={on => command(on ? 'open' : 'close')} />}
      />
      {item?.enabled && (
        <div className="flex flex-wrap gap-1 px-4 pb-3">
          <Button size="sm" variant="outline" aria-pressed={item.pinned} onClick={() => command('pin')}>
            {item.pinned ? tr('取消置顶') : tr('窗口置顶')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => command('pass')}>
            {item.pass === 'auto' ? tr('鼠标穿透：自动') : item.pass === 'always' ? tr('鼠标穿透：始终') : tr('鼠标穿透：关闭')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => command('display')}>{tr('移至下一显示器')}</Button>
          {resizable && <>
            <Button size="sm" variant="outline" onClick={() => command('smaller')}>{tr('缩小挂件')}</Button>
            <Button size="sm" variant="outline" onClick={() => command('larger')}>{tr('放大挂件')}</Button>
          </>}
          <Button size="sm" variant="outline" onClick={() => command('reset')}>{tr('重置位置和大小')}</Button>
        </div>
      )}
      {item?.failed && (
        <Button className="mx-4 mb-2" size="sm" variant="outline" onClick={() => command('close')}>{tr('停止自动恢复')}</Button>
      )}
      {copy && !item?.enabled && (
        <Button className="mx-4 mb-2" size="sm" variant="outline" onClick={() => command('remove')}>{tr('删除挂件副本')}</Button>
      )}
    </div>
  )
}

/**
 * 桌面挂件设置分组。
 *
 * 传 `pluginId` 时只列该插件的挂件（挂在插件详情页里），行标题不再重复插件名；
 * 不传时列全部（兼容独立挂载）。没有挂件时返回 null，不留空分组。
 */
export function WidgetSettings({ app, host, pluginId }: { app: AgentApp; host: DesktopWidgets; pluginId?: string }) {
  const tr = useT(), language = useLanguage()
  const windows = useSyncExternalStore(host.subscribe, host.snapshot)
  const widgets = usePluginSurfaces(app).filter(surface =>
    surface.placement === 'desktop-widget' && (!pluginId || surface.pluginId === pluginId))
  if (!widgets.length) return null
  const instances = new Map(windows.map(item => [item.key, item]))
  return (
    <SettingsGroup title={tr('桌面挂件')}>
      {widgets.map(surface => {
        const ids = [surface.key, ...windows.filter(w => w.key.startsWith(surface.key + '#')).map(w => w.key)]
        const name = localizePluginText(surface.pluginI18n, language, `surface.${surface.id}.title`, surface.title)
        const plugin = localizePluginText(surface.pluginI18n, language, 'name', surface.pluginName)
        return (
          <div key={surface.key}>
            {ids.map((key, index) => (
              <InstanceRow key={key} item={instances.get(key)} copy={index > 0}
                title={`${pluginId ? name : `${plugin} · ${name}`}${ids.length > 1 ? ` · ${index + 1}` : ''}`}
                resizable={surface.widget?.resizable !== false} command={action => host.command(key, action)} />
            ))}
            <Button className="mx-4 mb-3" size="sm" variant="outline" disabled={ids.length >= 8} onClick={() => host.command(surface.key, 'add')}>
              {tr('添加挂件副本')}
            </Button>
          </div>
        )
      })}
    </SettingsGroup>
  )
}
