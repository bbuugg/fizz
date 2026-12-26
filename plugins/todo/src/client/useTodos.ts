import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import {
  applyTodoAction,
  type TodoAction,
  type TodoChange,
  type TodoResult,
  type TodoState
} from '../shared/todo'

const REASONS: Record<Exclude<TodoResult, 'ok'>, string> = {
  empty: '待办内容不能为空',
  long: '待办内容过长',
  full: '待办数量已达上限',
  missing: '这条待办已不存在',
  invalid: '操作已失效'
}

/** 勾选 / 编辑 / 删除 / 清空先改本地状态，不等 RPC 往返；新增等服务端分配 id。 */
const OPTIMISTIC: ReadonlySet<TodoAction['type']> = new Set([
  'toggle',
  'edit',
  'remove',
  'clearCompleted'
])

/**
 * 待办数据：初次进面拉一次全量，之后靠服务端 `todo` 事件跨窗口同步。
 * 窗口重新聚焦时补拉一次，兜住断线期间错过的广播。
 *
 * 乐观更新期间把服务端最新状态暂存在 `serverState`，等所有在途指令都落定后再一次性对齐，
 * 避免较慢的回包把刚点完的勾选闪回去。
 */
export function useTodos(ctx: PluginClientRenderContext) {
  const [state, setState] = useState<TodoState | null>(null)
  const [offline, setOffline] = useState(false)
  const latest = useRef(ctx)
  latest.current = ctx
  const stateRef = useRef<TodoState | null>(null)
  const serverState = useRef<TodoState | null>(null)
  const pending = useRef(0)

  const commit = useCallback((next: TodoState | null) => {
    if (!next) return
    stateRef.current = next
    setState(next)
  }, [])

  const acceptServer = useCallback(
    (next: TodoState | null | undefined) => {
      if (!next || !Array.isArray(next.items) || typeof next.revision !== 'number') return
      if (!serverState.current || next.revision > serverState.current.revision) serverState.current = next
      if (pending.current === 0) commit(serverState.current)
    },
    [commit]
  )

  const settle = useCallback(() => {
    if (pending.current > 0) return
    if (serverState.current) commit(serverState.current)
  }, [commit])

  const send = useCallback(
    async (action: TodoAction): Promise<boolean> => {
      const { rpc, notify, i18n } = latest.current
      let tracked = false
      if (OPTIMISTIC.has(action.type) && stateRef.current) {
        const preview = applyTodoAction(stateRef.current, action, { now: Date.now(), id: '' })
        if (preview.result !== 'ok') {
          notify.info(i18n.t(REASONS[preview.result]))
          return false
        }
        if (preview.changed) {
          pending.current++
          tracked = true
          commit(preview.state)
        }
      }
      try {
        const change = await rpc<TodoChange>('todo', action)
        setOffline(false)
        if (!change || typeof change !== 'object' || !change.state) {
          throw new Error(i18n.t('操作已失效'))
        }
        acceptServer(change.state)
        if (change.result !== 'ok') {
          if (tracked) pending.current = Math.max(0, pending.current - 1)
          settle()
          notify.info(i18n.t(REASONS[change.result]))
          return false
        }
        if (tracked) pending.current = Math.max(0, pending.current - 1)
        settle()
        return true
      } catch (error) {
        if (tracked) pending.current = Math.max(0, pending.current - 1)
        setOffline(true)
        settle()
        notify.error(error instanceof Error ? error.message : String(error))
        return false
      }
    },
    [acceptServer, commit, settle]
  )

  const { subscribe } = ctx
  useEffect(() => {
    const off = subscribe('todo', data => acceptServer(data as TodoState))
    const sync = () => {
      if (!document.hidden) void send({ type: 'sync' })
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    return () => {
      off()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
    }
  }, [subscribe, send, acceptServer])

  return { state, offline, send, reload: () => send({ type: 'sync' }) }
}
