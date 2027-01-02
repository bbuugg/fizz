/**
 * 本地文件管理器的回收站状态（只有本地有；SFTP 是直接删除，没有回收站）。
 *
 * 与文件浏览分开：回收站的条目 id 空间是 `FmTrashItem.id`，不是路径，混进通用选中/菜单
 * 只会让共享层到处长分支。选中的三条语义仍然复用共享纯函数 `applySelection`。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { AgentApi } from '@fizz/agent-client/api'
import type { FmTrashItem, FmTaskOperation } from '@fizz/workspace'
import { t } from '@fizz/i18n'
import { onDirectoryChanged, transferId } from '@fizz/agent-kit/shared/lib/file-transfer/jobs'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { applySelection } from '@fizz/agent-kit/features/file-browser/browser-selection'

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function useTrash(active = true) {
  const { app } = useAppContext()
  const apiRef = useRef(app.api)
  apiRef.current = app.api

  const files = (): AgentApi['files'] => {
    const api = apiRef.current
    if (!api) throw new Error(t('还没连上服务端，稍后再试'))
    return api.files
  }

  const [items, setItems] = useState<FmTrashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())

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
      if (opts?.silent) toast.error(t('刷新回收站失败：{reason}', { reason: message }))
      else setError(message)
    } finally {
      if (aliveRef.current && seq === seqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (active) void load()
  }, [active, load])

  useEffect(() => {
    if (!active) return
    return onDirectoryChanged((dir) => {
      if (dir === '*') void load({ silent: true })
    })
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

  /** 提交即返回，离开回收站页面不影响任务；完成后的统一通知会刷新清单。 */
  const enqueue = useCallback(async (operations: FmTaskOperation[]) => {
    if (!operations.length) return
    try {
      await files().startOperationTask({ taskId: transferId(), operations })
      if (aliveRef.current) setSelected(new Set())
      toast.info(t('已加入后台任务'))
    } catch (err) {
      toast.error(messageOf(err))
    }
  }, [])

  const restore = useCallback(
    (ids: string[]) => enqueue(ids.map(id => ({ op: 'restore', id }))),
    [enqueue]
  )
  const deleteForever = useCallback(
    (ids: string[]) => enqueue(ids.map(id => ({ op: 'deleteTrash', id }))),
    [enqueue]
  )
  const empty = useCallback(() => enqueue([{ op: 'emptyTrash' }]), [enqueue])

  return {
    items,
    loading,
    error,
    selected,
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
