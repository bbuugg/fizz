import { useRef, useState, type FormEvent } from 'react'
import { ListTodo, Plus, Trash2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { useTodos } from './useTodos'
import { TodoList } from './TodoList'

type Filter = 'all' | 'active' | 'done'

export function TodoPage({ ctx }: { ctx: PluginClientRenderContext }) {
  const { t } = ctx.i18n
  const { state, offline, send, reload } = useTodos(ctx)
  const [filter, setFilter] = useState<Filter>('all')
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)

  const items = state?.items ?? []
  const remaining = items.filter(item => !item.done).length
  const completed = items.length - remaining
  const visible =
    filter === 'active'
      ? items.filter(item => !item.done)
      : filter === 'done'
        ? items.filter(item => item.done)
        : items
  const percent = items.length > 0 ? (completed / items.length) * 100 : 0

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    setDraft('')
    input.current?.focus()
    const ok = await send({ type: 'add', text })
    if (!ok) setDraft(text)
  }

  return (
    <section className="td-page">
      <div className="td-page-inner">
        <header className="td-hero">
          <div className="td-hero-row">
            <span className="td-hero-badge" aria-hidden="true">
              <ListTodo />
            </span>
            <div className="td-hero-copy">
              <h1>{t('待办事项')}</h1>
              {state && items.length > 0 && (
                <p>{remaining > 0 ? t('{count} 项未完成', { count: remaining }) : t('全部完成')}</p>
              )}
            </div>
            {state && items.length > 0 && (
              <span className="td-hero-ratio" aria-label={`${t('已完成')} ${completed}/${items.length}`}>
                {completed}/{items.length}
              </span>
            )}
          </div>
          {state && items.length > 0 && (
            <div
              className="td-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={items.length}
              aria-valuenow={completed}
              aria-label={t('已完成')}
            >
              <span style={{ width: `${percent}%` }} />
            </div>
          )}
        </header>

        <form className="td-composer" onSubmit={submit}>
          <Input
            ref={input}
            variant="muted"
            value={draft}
            maxLength={500}
            placeholder={t('添加待办，回车保存')}
            aria-label={t('添加待办，回车保存')}
            onChange={event => setDraft(event.target.value)}
          />
          <Button type="submit" className="td-composer-submit" disabled={!draft.trim()} aria-label={t('添加')}>
            <Plus />
            <span className="td-submit-label">{t('添加')}</span>
          </Button>
        </form>

        {offline && (
          <div className="td-banner" role="status">
            <span>{t('连接失败')}</span>
            <button type="button" className="td-link" onClick={() => void reload()}>
              {t('重试')}
            </button>
          </div>
        )}

        {!state ? (
          <div className="td-skeleton" aria-label={t('加载中…')}>
            {[0, 1, 2].map(i => (
              <div className="td-skeleton-row" key={i}>
                <span className="td-skeleton-dot" />
                <span className="td-skeleton-line" style={{ width: `${72 - i * 14}%` }} />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="td-empty">
            <span className="td-empty-icon" aria-hidden="true">
              <ListTodo />
            </span>
            <span>{t('还没有待办')}</span>
          </div>
        ) : (
          <>
            <div className="td-toolbar">
              <SegmentedToggle<Filter>
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: t('全部') },
                  { value: 'active', label: t('未完成') },
                  { value: 'done', label: t('已完成') }
                ]}
              />
              {completed > 0 && (
                <button
                  type="button"
                  className="td-clear"
                  onClick={() => void send({ type: 'clearCompleted' })}
                >
                  <Trash2 />
                  <span>{t('清除已完成')}</span>
                </button>
              )}
            </div>
            {visible.length > 0 ? (
              <TodoList items={visible} send={send} t={t} />
            ) : (
              <div className="td-empty td-empty-small">
                <span>{t('暂无待办')}</span>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
