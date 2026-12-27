/** 会话模块只贡献快捷操作与专用搜索页，不在命令根页罗列会话或聚合正文结果。 */
import { MessageSquarePlus, Search } from 'lucide-react'
import type { AgentPaletteModule } from '@fizz/agent-kit/shared/lib/agent-palette'
import { formatShortcut } from '@fizz/agent-kit/shared/lib/shortcuts'
import { CommandPaletteSearch } from './CommandPaletteSearch'
import type { PaletteCommand } from '@fizz/agent-kit/shared/lib/palette-modules'

export const agentPaletteModule: AgentPaletteModule = {
  id: 'agent',
  resolve({ app, t, onOpenConversation, onNewConversation, shortcuts, compact }, actions) {
    const active = app.activeWorkspaceId
    const commands: PaletteCommand[] = [{ id: 'search', group: t('快捷操作'),
      title: actions.query.trim() ? t('在所有会话中搜索「{query}」', { query: actions.query.trim() }) : t('搜索会话'),
      icon: <Search aria-hidden="true" />, keywords: ['search', 'find', '搜索', '查找', '查找会话', '全部', '全局'], page: true, alwaysVisible: true,
      execute: () => actions.push('search', undefined, actions.query) }]
    if (active && onNewConversation) {
      commands.push({ id: 'new', group: t('快捷操作'), title: t('新建会话'),
        icon: <MessageSquarePlus aria-hidden="true" />, keywords: ['new', 'conversation', '会话', '新建', '新消息'],
        shortcut: compact ? undefined : formatShortcut(shortcuts.find(entry => entry.action === 'new-conversation')?.accelerator ?? ''),
        execute: () => actions.run(() => onNewConversation(active)) })
    }
    const api = app.api
    return { commands,
      page: id => id === 'search' ? { id, title: t('搜索会话'), description: t('按标题与消息内容搜索全部会话'), shouldFilter: false,
        render: props => <CommandPaletteSearch api={api} active={props.active} lifetime={props.actions.signal} keyword={props.query} conversations={app.conversations}
          workspaces={app.workspaces} onKeywordChange={props.onQueryChange} onBack={props.actions.back} listRef={props.listRef}
          onOpenHit={hit => props.actions.run(() => onOpenConversation(hit.conversationId, hit.workspaceId))} />,
      } : undefined,
    }
  },
}
