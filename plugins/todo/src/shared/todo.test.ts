/**
 * 防回归：待办指令必须是纯函数（不就地改旧状态）、校验空文本 / 超长 / 上限，
 * 且读取损坏存档时逐条收敛而不是整份丢弃或崩溃。
 */
import { describe, expect, it } from 'vitest'
import {
  TODO_MAX_ITEMS,
  TODO_MAX_TEXT,
  applyTodoAction,
  cleanText,
  initialTodoState,
  sanitizeState,
  type TodoState
} from './todo'

const env = { now: 1000, id: 'id-1' }

function withItems(...items: TodoState['items']): TodoState {
  return { revision: 3, items }
}

describe('todo actions', () => {
  it('adds normalized text at the front and bumps revision', () => {
    const before = initialTodoState()
    const change = applyTodoAction(before, { type: 'add', text: '  写\n  测试  ' }, env)
    expect(change.result).toBe('ok')
    expect(change.changed).toBe(true)
    expect(change.state.revision).toBe(1)
    expect(change.state.items).toEqual([{ id: 'id-1', text: '写 测试', done: false, createdAt: 1000 }])
    expect(before).toEqual({ revision: 0, items: [] })
  })

  it('rejects empty, overlong and over-capacity additions', () => {
    const empty = applyTodoAction(initialTodoState(), { type: 'add', text: '   ' }, env)
    expect(empty.result).toBe('empty')
    expect(empty.changed).toBe(false)

    const long = applyTodoAction(initialTodoState(), { type: 'add', text: 'x'.repeat(TODO_MAX_TEXT + 1) }, env)
    expect(long.result).toBe('long')

    const full = withItems(
      ...Array.from({ length: TODO_MAX_ITEMS }, (_, i) => ({
        id: `i-${i}`,
        text: `item ${i}`,
        done: false,
        createdAt: i
      }))
    )
    const overflow = applyTodoAction(full, { type: 'add', text: 'one more' }, env)
    expect(overflow.result).toBe('full')
    expect(overflow.state).toBe(full)
  })

  it('toggles done and maintains doneAt', () => {
    const state = withItems({ id: 'a', text: 'A', done: false, createdAt: 1 })
    const done = applyTodoAction(state, { type: 'toggle', id: 'a' }, { now: 2000, id: 'unused' })
    expect(done.state.items[0]).toEqual({ id: 'a', text: 'A', done: true, createdAt: 1, doneAt: 2000 })
    expect(state.items[0].done).toBe(false)

    const undone = applyTodoAction(done.state, { type: 'toggle', id: 'a' }, { now: 3000, id: 'unused' })
    expect(undone.state.items[0]).toEqual({ id: 'a', text: 'A', done: false, createdAt: 1 })
    expect('doneAt' in undone.state.items[0]).toBe(false)
  })

  it('reports missing ids without changing state', () => {
    const state = withItems({ id: 'a', text: 'A', done: false, createdAt: 1 })
    expect(applyTodoAction(state, { type: 'toggle', id: 'nope' }, env).result).toBe('missing')
    expect(applyTodoAction(state, { type: 'edit', id: 'nope', text: 'B' }, env).result).toBe('missing')
    expect(applyTodoAction(state, { type: 'remove', id: 'nope' }, env).result).toBe('missing')
  })

  it('edits text and skips no-op edits', () => {
    const state = withItems({ id: 'a', text: 'A', done: false, createdAt: 1 })
    const same = applyTodoAction(state, { type: 'edit', id: 'a', text: ' A ' }, env)
    expect(same.changed).toBe(false)
    expect(same.state).toBe(state)

    const edited = applyTodoAction(state, { type: 'edit', id: 'a', text: '  B  ' }, env)
    expect(edited.changed).toBe(true)
    expect(edited.state.items[0].text).toBe('B')
    expect(edited.state.revision).toBe(4)
    expect(applyTodoAction(state, { type: 'edit', id: 'a', text: '' }, env).result).toBe('empty')
  })

  it('removes an item and clears completed items', () => {
    const state = withItems(
      { id: 'a', text: 'A', done: true, createdAt: 1 },
      { id: 'b', text: 'B', done: false, createdAt: 2 }
    )
    const removed = applyTodoAction(state, { type: 'remove', id: 'a' }, env)
    expect(removed.state.items.map(item => item.id)).toEqual(['b'])

    const cleared = applyTodoAction(state, { type: 'clearCompleted' }, env)
    expect(cleared.changed).toBe(true)
    expect(cleared.state.items.map(item => item.id)).toEqual(['b'])

    const noneDone = applyTodoAction(cleared.state, { type: 'clearCompleted' }, env)
    expect(noneDone.changed).toBe(false)
    expect(noneDone.state).toBe(cleared.state)
  })

  it('treats sync as a no-op and rejects unknown actions', () => {
    const state = initialTodoState()
    expect(applyTodoAction(state, { type: 'sync' }, env)).toEqual({ state, result: 'ok', changed: false })
    expect(applyTodoAction(state, { type: 'nope' } as never, env).result).toBe('invalid')
  })

  it('cleans whitespace text', () => {
    expect(cleanText(' a \n b ')).toBe('a b')
    expect(cleanText(123)).toBeNull()
  })
})

describe('sanitizeState', () => {
  it('drops broken and duplicate entries while keeping valid ones', () => {
    const state = sanitizeState({
      revision: 7,
      items: [
        { id: 'a', text: ' A ', done: true, createdAt: 5, doneAt: 9 },
        { id: 'a', text: 'duplicate', done: false, createdAt: 1 },
        { id: '', text: 'no id', done: false, createdAt: 1 },
        { id: 'b', text: '   ', done: false, createdAt: 1 },
        { id: 'c', text: 'x'.repeat(TODO_MAX_TEXT + 1), done: false, createdAt: 1 },
        { id: 'd', text: 'D', done: false, createdAt: 'bad' },
        null
      ]
    })
    expect(state.revision).toBe(7)
    expect(state.items).toEqual([
      { id: 'a', text: 'A', done: true, createdAt: 5, doneAt: 9 },
      { id: 'd', text: 'D', done: false, createdAt: 0 }
    ])
  })

  it('falls back to an empty state for garbage input', () => {
    expect(sanitizeState(null)).toEqual({ revision: 0, items: [] })
    expect(sanitizeState('oops')).toEqual({ revision: 0, items: [] })
    expect(sanitizeState({ revision: -3, items: 'nope' })).toEqual({ revision: 0, items: [] })
  })
})
