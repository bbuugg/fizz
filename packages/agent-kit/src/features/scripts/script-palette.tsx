/** 脚本是可单独插拔的模块；不依赖主机模块已注册，但运行仍由现有宿主对话框选择主机。 */
import { FileCode2 } from 'lucide-react'
import { CommandEmpty, CommandInput, CommandList } from '@fizz/ui/command'
import type { AgentPaletteModule } from '@fizz/agent-kit/shared/lib/agent-palette'
import { scriptSearchProvider } from '@fizz/agent-kit/shared/lib/palette-builtin-providers'
import { openRunScriptDialog } from '@fizz/agent-kit/shared/lib/script-run'
import { ScriptPaletteList } from './ScriptPaletteList'
export const scriptPaletteModule: AgentPaletteModule = {
  id: 'scripts',
  resolve({ app, t }, actions) {
    return {
      commands: app.scripts.length ? [{ id: 'list', group: t('主机'), title: t('运行脚本'), icon: <FileCode2 aria-hidden="true" />,
        detail: app.scripts.length, keywords: ['script', 'scripts', '脚本', '运行', 'run', '执行', '命令'], page: true,
        execute: () => actions.push('list') }] : [],
      providers: [scriptSearchProvider(app.scripts, app.scriptGroups ?? [], t('脚本'), t('未分组'), id => actions.run(() => openRunScriptDialog(id)))],
      page: id => id === 'list' ? { id, title: t('脚本'), description: t('选一个脚本，挑一台主机运行它'),
        render: props => <>
          <CommandInput leading={props.leading} aria-label={t('搜索脚本…')} placeholder={t('搜索脚本…')} value={props.query} onValueChange={props.onQueryChange} autoFocus />
          <CommandList ref={props.listRef} className="min-h-0 max-h-[min(24rem,calc(85dvh_-_7rem))] flex-1">
            <CommandEmpty>{t('没有匹配的脚本。')}</CommandEmpty>
            <ScriptPaletteList app={app} run={action => () => props.actions.run(action)} />
          </CommandList>
        </>,
      } : undefined,
    }
  },
}
