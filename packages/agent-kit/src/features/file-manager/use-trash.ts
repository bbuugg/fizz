/**
 * 本地文件管理器的回收站状态（只有本地有；SFTP 是直接删除，没有回收站）。
 *
 * 与文件浏览分开：回收站的条目 id 空间是 `FmTrashItem.id`，不是路径，混进通用选中/菜单
 * 只会让共享层到处长分支。选中的三条语义仍然复用共享纯函数 `applySelection`。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { AgentApi } from '@fizz/agent-client/api'
import type { FmTrashItem } from '@fizz/contracts/agent-api'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { applySelection } from '@fizz/agent-kit/features/file-browser/browser-selection'
import type { OpProgress } from '@fizz/agent-kit/features/file-browser/browser-types'

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function useTrash(active = true) {
  const { app } = useAppContext()
  const apiRef = useRef(app.api)
  apiRef.current = app.api

  const files = (): AgentApi['files'] => {
    const api = apiRef.current
    if (!api) throw new Error('还没连上服务端，稍后再试')
    return api.files
  }

  const [items, setItems] = useState<FmTrashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [progress, setProgress] = useState<OpProgress | null>(null)

  const seqRef = useRef(0)
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++seqRef.current
    if (!opts?.silent) setLoading(true)
    try {
      const result = await files().trash()
      if (!aliveRef.current || seq !== seqRef.current) return
      setItems(result.items)
      setError(null)
    } catch (err) {
      if (!aliveRef.current || seq !== seqRef.current) return
      const message = messageOf(err)
      if (opts?.silent) toast.error('刷新回收站失败：' + message)
      else setError(message)
    } finally {
      if (aliveRef.current && seq === seqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (active) void load()
  }, [active, load])

  // 条目变化后剔除已不存在的选中项
  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev
      const valid = new Set(items.filter((item) => prev.has(item.id)).map((item) => item.id))
      return valid.size === prev.size ? prev : valid
    })
  }, [items])

  const anchorRef = useRef<string | null>(null)
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  const clearSelection = useCallback(() => {
    setSelected(new Set())
    anchorRef.current = null
  }, [])

  const selectAll = useCallback(() => {
    setSelected(new Set(items.map((item) => item.id)))
    anchorRef.current = items.length ? items[items.length - 1].id : null
  }, [items])

  const selectItem = useCallback(
    (id: string, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
      const list = items.map((item) => item.id)
      const result = applySelection(list, selectedRef.current, anchorRef.current, id, event)
      anchorRef.current = result.anchor
      setSelected(result.selected)
    },
    [items]
  )

  /** 逐条跑，收集失败，最后静默刷新 */
  const runBatch = useCallback(
    async (label: string, ids: string[], fn: (id: string) => Promise<unknown>) => {
      if (!ids.length) return { ok: 0, failures: [] as string[] }
      const failures: string[] = []
      let ok = 0
      setProgress({ label, done: 0, total: ids.length })
      for (let i = 0; i < ids.length; i++) {
        try {
          await fn(ids[i])
          ok++
        } catch (err) {
          failures.push(messageOf(err))
        }
        if (!aliveRef.current) return { ok, failures }
        setProgress({ label, done: i + 1, total: ids.length })
      }
      setProgress(null)
      return { ok, failures }
    },
    []
  )

  const afterBatch = useCallback(
    (result: { ok: number; failures: string[] }, successText: string) => {
      if (result.ok) toast.success(`${successText} ${result.ok} 项`)
      if (result.failures.length) toast.error(result.failures[0])
      setSelected(new Set())
      void load({ silent: true })
    },
    [load]
  )

  const restore = useCallback(
    async (ids: string[]) => {
      const result = await runBatch('正在还原', ids, (id) => files().op({ op: 'restore', id }))
      afterBatch(result, '已还原')
    },
    [runBatch, afterBatch]
  )

  const deleteForever = useCallback(
    async (ids: string[]) => {
      const result = await runBatch('正在彻底删除', ids, (id) =>
        files().op({ op: 'deleteTrash', id })
      )
      afterBatch(result, '已彻底删除')
    },
    [runBatch, afterBatch]
  )

  const empty = useCallback(async () => {
    try {
      await files().op({ op: 'emptyTrash' })
      toast.success('回收站已清空')
      setSelected(new Set())
      void load({ silent: true })
    } catch (err) {
      toast.error(messageOf(err))
    }
  }, [load])

  return {
    items,
    loading,
    error,
    selected,
    progress,
    load,
    reload: load,
    selectItem,
    selectAll,
    clearSelection,
    setSelected,
    restore,
    deleteForever,
    empty
  }
}

export type TrashController = ReturnType<typeof useTrash>
