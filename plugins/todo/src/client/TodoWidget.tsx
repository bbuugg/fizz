import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ListTodo, Plus, Trash2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { useTodos } from './useTodos'
import { TodoList } from './TodoList'

export function TodoWidget({ ctx }: { ctx: PluginClientRenderContext }) {
  const widget = ctx.widget
  const { t } = ctx.i18n
  const { state, offline, send, reload } = useTodos(ctx)
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)

  // 透明窗口只让圆角卡片内响应点击，四角透出桌面。
  useEffect(() => {
    if (!widget) return
    return widget.setHitTest((x, y) => {
      const r = Math.min(20, innerWidth / 2, innerHeight / 2)
      return (
        Math.hypot(
          Math.max(0, r - Math.min(x, innerWidth - x)),
          Math.max(0, r - Math.min(y, innerHeight - y))
        ) <= r
      )
    })
  }, [widget])

  const items = state?.items ?? []
  const remaining = items.filter(item => !item.done).length
  const completed = items.length - remaining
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
    <section className="td-widget">
      <header className="td-widget-head">
        <div className="td-widget-title">
          <span className="td-widget-badge" aria-hidden="true">
            <ListTodo />
          </span>
          <span>{t('待办事项')}</span>
        </div>
      </header>

      <form className="td-composer td-composer-compact" onSubmit={submit}>
        <Input
          ref={input}
          variant="muted"
          value={draft}
          maxLength={500}
          placeholder={t('添加待办，回车保存')}
          aria-label={t('添加待办，回车保存')}
          onChange={event => setDraft(event.target.value)}
        />
        <Button
          type="submit"
          size="icon-sm"
          className="td-composer-submit"
          disabled={!draft.trim()}
          aria-label={t('添加')}
          title={t('添加')}
        >
          <Plus />
        </Button>
      </form>

      <div className="td-widget-body">
        {!state ? (
          offline ? (
            <div className="td-empty">
              <Button variant="outline" size="sm" onClick={() => void reload()}>
                {t('重试')}
              </Button>
            </div>
          ) : (
            <div className="td-skeleton td-skeleton-compact" aria-label={t('加载中…')}>
              {[0, 1, 2].map(i => (
                <div className="td-skeleton-row" key={i}>
                  <span className="td-skeleton-dot" />
                  <span className="td-skeleton-line" style={{ width: `${74 - i * 16}%` }} />
                </div>
              ))}
            </div>
          )
        ) : items.length === 0 ? (
          <div className="td-empty">
            <span className="td-empty-icon" aria-hidden="true">
              <ListTodo />
            </span>
            <span>{t('暂无待办')}</span>
          </div>
        ) : (
          <TodoList items={items} send={send} t={t} compact />
        )}
      </div>

      {state && items.length > 0 && (
        <>
          <div className="td-widget-progress" aria-hidden="true">
            <span style={{ width: `${percent}%` }} />
          </div>
          <footer className="td-widget-foot">
            <span>{remaining > 0 ? t('{count} 项未完成', { count: remaining }) : t('全部完成')}</span>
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
          </footer>
        </>
      )}
    </section>
  )
}
