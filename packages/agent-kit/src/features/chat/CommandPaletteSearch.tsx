/**
 * 命令面板的「搜索会话」二级视图：同一块面板，功能切换成会话搜索。
 *
 * 与命令面板的会话搜索共用服务端接口 `searchConversations`（侧栏那条已移除）：
 * 标题 + 消息正文都搜，结果带回命中片段；归档会话照搜（归档是收起来，不是消失）。
 * 这里只负责这一层视图 —— 进出二级的模式切换与 Esc 行为由 CommandPalette 编排
 * （Esc 拦截必须挂在 Radix 的 onEscapeKeyDown 上，所以搜索词的状态提升到那里）。
 */
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useEffect, useState, type RefObject } from 'react'
import { ArrowLeft, Loader2, MessageSquare } from 'lucide-react'
import type { ConversationSearchHit } from '@fizz/contracts/agent-api'
import {
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@fizz/ui/command'
import type { AgentApi } from '@fizz/agent-client/api'
import { conversationTitleHits, mergeConversationSearchHits } from '@fizz/agent-kit/shared/lib/conversation-search'
import { WorkspaceBadge } from './WorkspaceBadge'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'

/** 输入停顿多久才真的发请求（与侧栏搜索一致） */
const DEBOUNCE_MS = 250

export function CommandPaletteSearch({
  api,
  lifetime,
  active,
  keyword,
  conversations,
  workspaces,
  onKeywordChange,
  onBack,
  listRef,
  onOpenHit
}: {
  /** 可能为 null（尚未连上服务端）；此时只显示已有摘要的标题命中。 */
  api: AgentApi | null
  /** 模块注销时立即取消，即使 React 还没提交卸载。 */
  lifetime?: AbortSignal
  active: boolean
  /** 已同步的轻量摘要：标题搜索不发请求，不等待防抖。 */
  conversations: AgentApp['conversations']
  /** 搜索词：真源在 CommandPalette（Esc「先清词再返回」要读它） */
  keyword: string
  /** 工作区清单：结果图标与紧随标题的项目名称。 */
  workspaces: AgentApp['workspaces']
  onKeywordChange: (next: string) => void
  /** 返回根级命令列表（输入行左侧的返回按钮） */
  onBack: () => void
  listRef?: RefObject<HTMLDivElement | null>
  /** 点一条结果：打开那个会话（调用方负责关面板） */
  onOpenHit: (hit: ConversationSearchHit) => void
}) {
  const t = useT()
  const [remote, setRemote] = useState<{ api: AgentApi | null; keyword: string; hits: ConversationSearchHit[]; done: boolean; error: boolean }>({
    api: null, keyword: '', hits: [], done: false, error: false
  })
  const trimmed = keyword.trim().slice(0, 256)
  const titles = conversationTitleHits(conversations, trimmed, 20)
  const enoughTitles = titles.length >= 20
  const current = remote.api === api && remote.keyword === trimmed
  const results = mergeConversationSearchHits(titles, current ? remote.hits : [], 20)
  const searching = active && !!api && !!trimmed && !enoughTitles && (!current || !remote.done)
  const error = current && remote.error

  // 本地标题立即渲染；只有正文阶段防抖。离开、关面板或改词都走显式任务取消。
  useEffect(() => {
    if (!active || !api || !trimmed || enoughTitles || lifetime?.aborted) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setRemote({ api, keyword: trimmed, hits: [], done: false, error: false })
      void api.searchConversations(trimmed, 20, controller.signal).then(hits => {
        if (!controller.signal.aborted) setRemote({ api, keyword: trimmed, hits: hits ?? [], done: true, error: false })
      }, () => {
        if (!controller.signal.aborted) setRemote({ api, keyword: trimmed, hits: [], done: true, error: true })
      })
    }, DEBOUNCE_MS)
    const cancel = () => { clearTimeout(timer); controller.abort() }
    lifetime?.addEventListener('abort', cancel, { once: true })
    return () => { cancel(); lifetime?.removeEventListener('abort', cancel) }
  }, [active, trimmed, api, enoughTitles, lifetime])

  return (
    <>
      <CommandInput
        leading={
          <button
            type="button"
            aria-label={t('返回命令列表')}
            onClick={onBack}
            className="-ml-1 flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
          </button>
        }
        aria-label={t('搜索会话…')}
        placeholder={t("搜索会话…")}
        value={keyword}
        onValueChange={onKeywordChange}
        autoFocus
        icon={
          searching ? (
            /* 搜索进行中：把输入框的搜索图标换成转圈，进度信号收敛在图标位置 */
            <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label={t('搜索中')} />
          ) : undefined
        }
      />
      <CommandList ref={listRef} style={{ overflowAnchor: 'none' }} className="min-h-0 max-h-[min(24rem,calc(85dvh_-_7rem))] flex-1">
        {/* cmdk 不再按标题二次过滤；先展示当前词的标题，再补正文，不沿用旧词结果。 */}
        {!trimmed ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t('输入关键词，按标题与消息内容搜索全部会话')}
          </p>
        ) : results.length > 0 ? (
          <CommandGroup heading={t('会话')}>
            {results.map((hit) => {
              const key = hit.conversationId
              const workspace = workspaces.find((w) => w.id === hit.workspaceId)
              const workspaceName = workspace?.name
              return (
                <CommandItem
                  key={key}
                  value={`${hit.title || t('未命名会话')} ${key}`}
                  keywords={[hit.title, workspaceName].filter((s): s is string => !!s)}
                  onSelect={() => onOpenHit(hit)}
                >
                  {workspace ? <WorkspaceBadge name={workspace.name} iconData={workspace.iconData} className="size-4 shrink-0" /> : <MessageSquare aria-hidden="true" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{hit.title || t('未命名会话')}</span>
                      {workspaceName && <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">
                        {workspaceName}
                      </span>}
                      {hit.archived && (
                        <span className="shrink-0 text-[0.6875rem] text-muted-foreground">{t('已归档')}</span>
                      )}
                    </div>
                    {hit.where === 'message' && (
                      <p className="truncate text-xs text-muted-foreground">
                        {hit.role === 'user' ? t('我：') : ''}
                        {hit.snippet}
                      </p>
                    )}
                  </div>
                </CommandItem>
              )
            })}
          </CommandGroup>
        ) : searching ? (
          /* 标题仍可选择，正文等待状态由输入框图标显示。 */
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {t('搜索中…')}
          </div>
        ) : error ? null : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t('没有匹配「{keyword}」的会话', { keyword: trimmed })}
          </p>
        )}
        {!!trimmed && error && <p role="status" className="px-2 py-4 text-sm text-muted-foreground">{t('此数据源暂不可用，其他结果不受影响')}</p>}
      </CommandList>
    </>
  )
}
