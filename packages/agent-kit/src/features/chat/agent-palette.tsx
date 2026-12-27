/** 会话模块的命令、跨项目搜索和搜索页；通用面板不再识别会话字段。 */
import { MessageSquare, MessageSquarePlus, Search } from 'lucide-react'
import type { ConversationSearchHit } from '@fizz/contracts/agent-api'
import type { PaletteResultItem } from '@fizz/contracts'
import type { AgentPaletteModule } from '@fizz/agent-kit/shared/lib/agent-palette'
import { conversationTitleHits } from '@fizz/agent-kit/shared/lib/conversation-search'
import { conversationTitle } from '@fizz/agent-kit/shared/lib/conversation-title'
import { formatShortcut } from '@fizz/agent-kit/shared/lib/shortcuts'
import { CommandPaletteSearch } from './CommandPaletteSearch'
import type { PaletteCommand } from '@fizz/agent-kit/shared/lib/palette-modules'

export const agentPaletteModule: AgentPaletteModule = {
  id: 'agent',
  resolve({ app, t, onOpenConversation, onNewConversation, shortcuts, compact }, actions) {
    const active = app.activeWorkspaceId
    const commands: PaletteCommand[] = [{ id: 'search', group: t('会话'),
      title: actions.query.trim() ? t('在所有会话中搜索「{query}」', { query: actions.query.trim() }) : t('搜索会话'),
      icon: <Search aria-hidden="true" />, keywords: ['search', 'find', '搜索', '查找', '查找会话', '全部', '全局'], page: true, alwaysVisible: true,
      execute: () => actions.push('search', undefined, actions.query) }]
    if (active) {
      if (onNewConversation) commands.push({ id: 'new', group: t('会话'), title: t('新建会话'),
        icon: <MessageSquarePlus aria-hidden="true" />, keywords: ['new', 'conversation', '会话', '新建', '新消息'],
        shortcut: compact ? undefined : formatShortcut(shortcuts.find(entry => entry.action === 'new-conversation')?.accelerator ?? ''),
        execute: () => actions.run(() => onNewConversation(active)) })
      commands.push(...app.conversations.filter(conversation => conversation.workspaceId === active && !conversation.archivedAt).map(conversation => ({
        id: `open:${conversation.id}`, group: t('会话'), title: conversationTitle(conversation.title), keywords: ['conversation', conversationTitle(conversation.title)],
        icon: <MessageSquare aria-hidden="true" />, detail: conversation.messageCount,
        execute: () => actions.run(() => onOpenConversation(conversation.id, conversation.workspaceId)),
      })))
    }
    const items = (hits: ConversationSearchHit[]): PaletteResultItem[] => hits.map(hit => ({
      id: hit.conversationId, path: [hit.conversationId], title: hit.title || t('未命名会话'), description: hit.where === 'message' ? hit.snippet : undefined,
      kind: 'action', action: { type: 'rpc', method: 'conversation.open', payload: { id: hit.conversationId, workspaceId: hit.workspaceId } },
      breadcrumb: [app.workspaces.find(workspace => workspace.id === hit.workspaceId)?.name ?? ''],
    }))
    const api = app.api
    return { commands,
      providers: [{ key: 'builtin:conversation-search', definition: { id: 'conversation-search', title: t('搜索会话'), rpc: 'search' },
        searchOnly: true, context: api, itemIcon: () => 'conversation',
        preview: query => ({ items: items(conversationTitleHits(app.conversations, query.query, query.limit)) }),
        ...(api ? { load: async (query: import('@fizz/contracts').PaletteQuery, signal?: AbortSignal) => {
          if (conversationTitleHits(app.conversations, query.query, query.limit).length >= query.limit) return { items: [] }
          return { items: items(await api.searchConversations(query.query, query.limit, signal) ?? []) }
        } } : {}),
        execute: item => {
          const id = item.id
          // 校验结果身份；正文命中可能尚未同步进清单，仍由宿主按 ID 读取。
          const payload = item.action?.type === 'rpc' ? item.action.payload as { id: string; workspaceId?: string } : undefined
          if (payload?.id === id) actions.run(() => onOpenConversation(id, payload.workspaceId))
        },
      }],
      page: id => id === 'search' ? { id, title: t('搜索会话'), description: t('按标题与消息内容搜索全部会话'), shouldFilter: false,
        render: props => <CommandPaletteSearch api={api} active={props.active} lifetime={props.actions.signal} keyword={props.query} conversations={app.conversations}
          workspaces={app.workspaces} onKeywordChange={props.onQueryChange} onBack={props.actions.back}
          onOpenHit={hit => props.actions.run(() => onOpenConversation(hit.conversationId, hit.workspaceId))} />,
      } : undefined,
    }
  },
}
