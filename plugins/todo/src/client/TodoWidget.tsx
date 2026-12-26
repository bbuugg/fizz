import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { CheckCheck, ChevronRight, ListTodo, LoaderCircle, Plus, WifiOff } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import type { TodoAction } from '../shared/todo'
import { useTodos } from './useTodos'
import { TodoList } from './TodoList'

export function TodoWidget({ ctx }: { ctx: PluginClientRenderContext }) {
  const widget = ctx.widget
  const { t } = ctx.i18n
  const { state, offline, send, reload } = useTodos(ctx)
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const submitting = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const completedSummary = useRef<HTMLElement>(null)
  const inputId = useId()

  // 圆角与 CSS 保持一致，透明四角不拦截桌面点击。
  useEffect(() => {
    if (!widget) return
    return widget.setHitTest((x, y) => {
      const r = Math.min(20, innerWidth / 2, innerHeight / 2)
      return Math.hypot(
        Math.max(0, r - Math.min(x, innerWidth - x)),
        Math.max(0, r - Math.min(y, innerHeight - y))
      ) <= r
    })
  }, [widget])

  const items = state?.items ?? []
  const active = items.filter(item => !item.done)
  const completed = items.filter(item => item.done)

  // 分组间移动 / 删除会卸载当前行；先把键盘焦点交给相邻任务，避免掉回窗口根节点。
  const act = async (action: TodoAction) => {
    if (action.type === 'toggle' || action.type === 'remove') {
      const focused = document.activeElement
      const row = focused?.closest<HTMLElement>('.td-row')
      if (row && body.current?.contains(row)) {
        const neighbor = row.nextElementSibling ?? row.previousElementSibling
        const target = neighbor?.querySelector<HTMLButtonElement>('.td-check')
        if (target) target.focus()
        else if (row.closest('.td-widget-completed')) completedSummary.current?.focus()
        else input.current?.focus()
      }
    }
    return send(action)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text || submitting.current) return
    submitting.current = true
    setAdding(true)
    // 保留输入直至确认成功；失败时正文不会丢失，也不会覆盖下一条草稿。
    const ok = await send({ type: 'add', text })
    submitting.current = false
    setAdding(false)
    if (ok) {
      setDraft('')
      body.current?.scrollTo({ top: 0 })
    }
    input.current?.focus()
  }

  return (
    <section className="td-widget">
      <header className="td-widget-head">
        <div className="td-widget-title">
          <span className="td-widget-badge" aria-hidden="true"><ListTodo /></span>
          <h1>{t('待办事项')}</h1>
        </div>
        <p className="td-widget-subtitle" role="status">
          {!state ? t('加载中…') : items.length === 0 ? t('把想做的事，先记下来') :
            active.length > 0 ? t('{count} 项待完成', { count: active.length }) : t('全部完成，做得不错')}
        </p>
      </header>

      {offline && (
        <div className="td-banner td-widget-banner" role="status">
          <WifiOff aria-hidden="true" />
          <span>{t('连接失败')}</span>
          <Button type="button" variant="ghost" size="xs" onClick={() => void reload()}>
            {t('重试')}
          </Button>
        </div>
      )}

      <div className="td-widget-body" ref={body} aria-busy={!state && !offline}>
        {!state ? (
          !offline && <div className="td-skeleton td-skeleton-compact" role="status" aria-label={t('加载中…')}>
            {[0, 1, 2].map(i => (
              <div className="td-skeleton-row" key={i} aria-hidden="true">
                <span className="td-skeleton-dot" />
                <span className="td-skeleton-line" style={{ width: `${74 - i * 16}%` }} />
              </div>
            ))}
          </div>
        ) : (
          <>
            {active.length > 0 ? (
              <TodoList items={active} send={act} t={t} compact />
            ) : (
              <div className="td-widget-empty">
                <span className="td-widget-empty-icon" aria-hidden="true">
                  {completed.length > 0 ? <CheckCheck /> : <ListTodo />}
                </span>
                <strong>{completed.length > 0 ? t('所有待办已完成') : t('从一件小事开始')}</strong>
                <span>{completed.length > 0 ? t('休息一下，或记下新的计划') : t('在下方添加你的第一条待办')}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => input.current?.focus()}>
                  <Plus aria-hidden="true" />{t('添加待办')}
                </Button>
              </div>
            )}

            {completed.length > 0 && (
              <details className="td-widget-completed" onToggle={event => {
                if (!event.currentTarget.open) setConfirmClear(false)
              }}>
                <summary ref={completedSummary}>
                  <ChevronRight aria-hidden="true" />
                  <span>{t('已完成')}</span>
                  <span className="td-widget-count">{completed.length}</span>
                </summary>
                <TodoList items={completed} send={act} t={t} compact />
                <div className="td-widget-clear">
                  {confirmClear ? (
                    <>
                      <span>{t('清除全部已完成事项？')}</span>
                      <Button type="button" variant="ghost" size="xs" onClick={() => setConfirmClear(false)}>{t('取消')}</Button>
                      <Button type="button" variant="destructive" size="xs" onClick={() => {
                        input.current?.focus()
                        setConfirmClear(false)
                        void send({ type: 'clearCompleted' })
                      }}>{t('清除')}</Button>
                    </>
                  ) : (
                    <Button type="button" variant="ghost" size="xs" onClick={() => setConfirmClear(true)}>{t('清除已完成')}</Button>
                  )}
                </div>
              </details>
            )}
          </>
        )}
      </div>

      <footer className="td-widget-foot">
        <label htmlFor={inputId} className="td-widget-input-label">{t('添加待办')}</label>
        <form className="td-composer td-composer-compact" onSubmit={submit}>
          <Input
            ref={input}
            id={inputId}
            name="todo"
            variant="muted"
            value={draft}
            maxLength={500}
            required
            readOnly={adding}
            placeholder={t('接下来想做什么？')}
            enterKeyHint="done"
            onKeyDown={event => {
              if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
            }}
            onChange={event => setDraft(event.target.value)}
          />
          <Button type="submit" size="icon-sm" className="td-composer-submit" disabled={adding || !state}
            aria-label={adding ? t('正在添加…') : t('添加')} title={t('添加')}>
            {adding ? <LoaderCircle className="td-spinner" aria-hidden="true" /> : <Plus aria-hidden="true" />}
          </Button>
        </form>
        <span className="td-widget-hint">{t('回车添加 · 双击文字编辑')}</span>
      </footer>
    </section>
  )
}
