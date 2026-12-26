import { useEffect, useRef, useState } from 'react'
import { Check, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import type { TodoAction, TodoItem } from '../shared/todo'

interface ListProps {
  items: TodoItem[]
  send: (action: TodoAction) => Promise<boolean>
  t: (key: string, vars?: Record<string, string | number>) => string
  compact?: boolean
}

function TodoRow({ item, send, t }: { item: TodoItem; send: ListProps['send']; t: ListProps['t'] }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(item.text)
  const input = useRef<HTMLInputElement>(null)
  // Enter / Esc 主动结束编辑时，节点卸载可能补发 blur；不让它把已取消的草稿又存回去
  const skipBlur = useRef(false)

  useEffect(() => {
    if (!editing) return
    input.current?.focus()
    input.current?.select()
  }, [editing])

  const begin = () => {
    skipBlur.current = false
    setDraft(item.text)
    setEditing(true)
  }
  const cancel = () => {
    skipBlur.current = true
    setEditing(false)
    setDraft(item.text)
  }
  const save = () => {
    skipBlur.current = true
    const text = draft.trim()
    setEditing(false)
    if (!text || text === item.text) return
    void send({ type: 'edit', id: item.id, text })
  }

  return (
    <div className="td-row" data-done={item.done}>
      <button
        type="button"
        role="checkbox"
        aria-checked={item.done}
        aria-label={t('标记完成')}
        className="td-check"
        onClick={() => void send({ type: 'toggle', id: item.id })}
      >
        <Check />
      </button>
      {editing ? (
        <Input
          ref={input}
          variant="muted"
          className="td-edit"
          value={draft}
          aria-label={t('编辑待办')}
          title={t('按 Enter 保存，Esc 取消')}
          onChange={event => setDraft(event.target.value)}
          onBlur={() => {
            if (skipBlur.current) {
              skipBlur.current = false
              return
            }
            save()
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              save()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              cancel()
            }
          }}
        />
      ) : (
        <span className="td-text" title={item.text} onDoubleClick={begin}>
          {item.text}
        </span>
      )}
      {!editing && (
        <div className="td-actions">
          <Button variant="ghost" size="icon-xs" aria-label={t('编辑')} title={t('编辑')} onClick={begin}>
            <Pencil />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('删除')}
            title={t('删除')}
            onClick={() => void send({ type: 'remove', id: item.id })}
          >
            <Trash2 />
          </Button>
        </div>
      )}
    </div>
  )
}

export function TodoList({ items, send, t, compact }: ListProps) {
  return (
    <div className={compact ? 'td-list td-list-compact' : 'td-list'}>
      {items.map(item => (
        <TodoRow key={item.id} item={item} send={send} t={t} />
      ))}
    </div>
  )
}
