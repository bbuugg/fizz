import { useEffect, useId, useRef, useState } from 'react'
import { Check, LoaderCircle, Pencil, Trash2, X } from 'lucide-react'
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
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState(item.text)
  const input = useRef<HTMLInputElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const textId = useId()
  const hintId = useId()

  useEffect(() => {
    if (!editing) return
    input.current?.focus()
    input.current?.select()
  }, [editing])

  const begin = () => {
    setConfirmDelete(false)
    setDraft(item.text)
    setEditing(true)
  }
  const finish = () => {
    setEditing(false)
    requestAnimationFrame(() => editButton.current?.focus())
  }
  const save = async () => {
    const text = draft.trim()
    if (!text || pending.current) return
    if (text === item.text) {
      finish()
      return
    }
    pending.current = true
    setSaving(true)
    const ok = await send({ type: 'edit', id: item.id, text })
    pending.current = false
    setSaving(false)
    if (ok) finish()
    else input.current?.focus()
  }

  return (
    <div className="td-row" data-done={item.done} data-editing={editing} data-confirming={confirmDelete}>
      <button
        type="button"
        role="checkbox"
        aria-checked={item.done}
        aria-label={item.text}
        className="td-check"
        disabled={editing}
        onClick={() => void send({ type: 'toggle', id: item.id })}
      >
        <Check aria-hidden="true" />
      </button>
      {editing ? (
        <form className="td-edit-form" onSubmit={event => { event.preventDefault(); void save() }}>
          <Input
            ref={input}
            variant="muted"
            className="td-edit"
            value={draft}
            maxLength={500}
            required
            readOnly={saving}
            aria-label={t('编辑待办')}
            aria-describedby={hintId}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) {
                if (event.key === 'Enter') event.preventDefault()
                return
              }
              if (event.key === 'Escape' && !pending.current) {
                event.preventDefault()
                finish()
              }
            }}
          />
          <div className="td-edit-footer">
            <span id={hintId}>{t('按 Enter 保存，Esc 取消')}</span>
            <Button type="button" variant="ghost" size="icon-xs" disabled={saving}
              aria-label={t('取消')} title={t('取消')} onClick={finish}><X aria-hidden="true" /></Button>
            <Button type="submit" variant="ghost" size="icon-xs" disabled={saving}
              aria-label={t('保存')} title={t('保存')}>
              {saving ? <LoaderCircle className="td-spinner" aria-hidden="true" /> : <Check aria-hidden="true" />}
            </Button>
          </div>
        </form>
      ) : (
        <span id={textId} className="td-text" title={item.text} onDoubleClick={begin}>{item.text}</span>
      )}
      {!editing && (confirmDelete ? (
        <div className="td-delete-confirm">
          <span>{t('删除这条待办？')}</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t('取消')} title={t('取消')}
            onClick={() => { setConfirmDelete(false); requestAnimationFrame(() => deleteButton.current?.focus()) }}>
            <X aria-hidden="true" />
          </Button>
          <Button type="button" variant="destructive" size="icon-xs" aria-label={t('确认删除')}
            aria-describedby={textId} title={t('确认删除')} onClick={() => void send({ type: 'remove', id: item.id })}>
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <div className="td-actions">
          <Button ref={editButton} type="button" variant="ghost" size="icon-xs" aria-label={t('编辑')}
            aria-describedby={textId} title={t('编辑')} onClick={begin}><Pencil aria-hidden="true" /></Button>
          <Button ref={deleteButton} type="button" variant="ghost" size="icon-xs" aria-label={t('删除')}
            aria-describedby={textId} title={t('删除')} onClick={() => setConfirmDelete(true)}>
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      ))}
    </div>
  )
}

export function TodoList({ items, send, t, compact }: ListProps) {
  return (
    <div className={compact ? 'td-list td-list-compact' : 'td-list'}>
      {items.map(item => <TodoRow key={item.id} item={item} send={send} t={t} />)}
    </div>
  )
}
