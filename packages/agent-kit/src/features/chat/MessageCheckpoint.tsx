import { ArrowRight, ChevronDown } from 'lucide-react'
import { Checkpoint, CheckpointIcon, CheckpointTrigger } from '@fizz/ui/checkpoint'
import { Button } from '@fizz/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@fizz/ui/collapsible'
import { HISTORY_CHARACTER_LIMIT, HISTORY_QUERY_LIMIT, type AgentHandoff, type HistoryReceipt } from '@fizz/contracts/types'
import { useT } from '@fizz/agent-kit/shared/lib/language'

const historyStatus = {
  disabled: '未授权历史回查', unsupported: '未声明 HTTP MCP 支持', failed: '未能提供历史工具',
  offered: '已提供历史工具，未回查', used: '已回查历史', empty: '本次无新增交接记录', revoked: '回查授权已失效'
}
const actions = { overview: '概况', search: '搜索', read: '读取', around: '前后文', tools: '工具记录', tasks: '任务清单' }

/** 自动交接与主动查询独立记账。旧消息没有回执时仍只显示模型标记。 */
export function MessageCheckpoint({ model, from, handoff, historyQueries, history, onSource }: {
  historyQueries?: number
  history?: HistoryReceipt
  onSource?: (messageId: string) => void
  model: string
  from?: string
  handoff?: AgentHandoff
}) {
  const t = useT()
  const confirmed = handoff?.mode === 'unconfirmed' ? undefined : handoff
  const label = (
    <>
      <CheckpointIcon />
      {from && <>
        <span className="max-w-1/3 truncate">{from}</span>
        <ArrowRight aria-hidden="true" className="size-3 shrink-0" />
        <span className="sr-only">{t('切换至')}</span>
      </>}
      <span className="min-w-0 truncate font-medium text-foreground">{model}</span>
      {!history && !!historyQueries && <span className="shrink-0">{t('回查 {count} 次', { count: historyQueries })}</span>}
      {handoff?.mode === 'unconfirmed' && <span className="shrink-0 text-destructive">{t('交接未确认')}</span>}
    </>
  )
  if (!confirmed && !history?.queries && (!history || (!handoff && !from && history.status !== 'failed'))) {
    return <Checkpoint>{label}</Checkpoint>
  }
  const status = !confirmed ? null : confirmed.mode === 'incremental' ? t('已补充 {count} 条', { count: confirmed.messages })
    : confirmed.mode === 'rebuilt' ? t('已重建会话') : t('已交接 {count} 条', { count: confirmed.messages })
  return (
    <Collapsible className="min-w-0">
      <Checkpoint>
        {label}
        <CollapsibleTrigger asChild>
          <CheckpointTrigger size="xs" className="group/handoff pointer-coarse:min-h-8">
            <span className="sr-only">{confirmed ? t('交接详情') : t('回查详情')} · {model} · </span>
            {status}
            {confirmed?.truncated && <span>{t('已截断')}</span>}
            {history && (history.queries ? t('回查 {count} 次', { count: history.queries }) : !confirmed && t('回查详情'))}
            <ChevronDown aria-hidden="true" className="size-3 group-aria-expanded/handoff:rotate-180" />
          </CheckpointTrigger>
        </CollapsibleTrigger>
      </Checkpoint>
      <CollapsibleContent className="mt-2 rounded-lg border bg-muted/30 p-3 text-xs leading-relaxed wrap-anywhere text-muted-foreground">
        <div className="font-medium text-foreground">{from && `${from} → `}{model}</div>
        {confirmed && <div className="mt-1 flex flex-wrap gap-x-3">
          <span>{confirmed.mode === 'incremental' ? t('已沿用原生会话') : confirmed.mode === 'rebuilt' ? t('已从历史重建上下文') : t('首次交接')}</span>
          <span>{confirmed.delivery === 'native' ? t('原生历史注入') : t('文本交接')}</span>
          <span>{t('来自 {count} 条消息', { count: confirmed.messages })}</span>
          {!!confirmed.todos && <span>{t('{count} 项任务', { count: confirmed.todos })}</span>}
        </div>}
        {confirmed?.truncated && <p className="mt-1">{t('交接超出长度限制，部分内容已省略。')}</p>}
        {history && <div className="mt-2 space-y-1 border-t pt-2">
          <div className="font-medium text-foreground">{t(historyStatus[history.status])}</div>
          {!!history.messages && <p>{history.scope === 'incremental' ? t('仅本次交接') : t('此前历史')} · {t('可查 {count} 条消息', { count: history.messages })}</p>}
          {!!history.queries && <p>{history.scope === 'builtin' ? t('返回 {count} 字符', { count: history.characters })
            : t('回查 {used}/{limit} 次 · 返回 {chars}/{max} 字符', { used: history.queries, limit: HISTORY_QUERY_LIMIT, chars: history.characters, max: HISTORY_CHARACTER_LIMIT })}</p>}
          {history.exhausted && <p>{t('本轮回查预算已用完')}</p>}
          {onSource && !!history.sources.length && <div className="flex flex-wrap gap-1">
            {history.sources.map(({ action, messageId }, i) => <Button key={`${action}:${messageId}`} type="button" size="xs" variant="outline"
              onClick={() => onSource(messageId)}>{t(actions[action])} · {t('查看原文 {index}', { index: i + 1 })}</Button>)}
          </div>}
        </div>}
        {confirmed?.preview && <div className="mt-2 border-t pt-2">
          <div>{t('交接摘录')}</div>
          <p className="mt-1 whitespace-pre-wrap text-foreground">{confirmed.preview}</p>
        </div>}
      </CollapsibleContent>
    </Collapsible>
  )
}
