/** 两端独立提交操作；控制期间不接纳旧轮询，切换连接后不回填旧结果。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import type { Methods, Role, StatusInfo } from '../shared/types'
import { mergeRoleStatus } from './status-bar-state'

export type Control = 'start' | 'stop' | 'restart'
export function useFrpStatus(call: RpcClient<Methods>, onError: (error: unknown) => void, interval = 10_000) {
  const [status, setStatus] = useState<StatusInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState({ frpc: false, frps: false })
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(false)
  const controlling = useRef(new Set<Role>())
  const sequence = useRef(0)
  const generation = useRef(0)
  const reload = useCallback(async () => {
    if (!mounted.current || controlling.current.size) return
    const owner = generation.current
    const seq = ++sequence.current
    setRefreshing(true)
    try {
      const next = await call('status')
      if (mounted.current && owner === generation.current && seq === sequence.current) { setStatus(next); setError(null) }
    } catch (err) {
      if (mounted.current && owner === generation.current && seq === sequence.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current && owner === generation.current && seq === sequence.current) setRefreshing(false)
    }
  }, [call])
  useEffect(() => {
    mounted.current = true
    const owner = ++generation.current
    controlling.current = new Set()
    setBusy({ frpc: false, frps: false })
    setStatus(null)
    setError(null)
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      await reload()
      if (!disposed) timer = setTimeout(() => void poll(), interval)
    }
    void poll()
    return () => { disposed = true; mounted.current = false; generation.current = owner + 1; clearTimeout(timer) }
  }, [reload, interval])
  const control = useCallback(async (role: Role, method: Control) => {
    if (!mounted.current || controlling.current.has(role)) return
    controlling.current.add(role)
    const owner = generation.current
    ++sequence.current
    setBusy(previous => ({ ...previous, [role]: true }))
    setRefreshing(false)
    try {
      const next = await call(method, { role })
      if (mounted.current && owner === generation.current) {
        setStatus(previous => mergeRoleStatus(previous, next))
        setError(null)
      }
    } catch (err) {
      if (mounted.current && owner === generation.current) onError(err)
    } finally {
      if (mounted.current && owner === generation.current) {
        controlling.current.delete(role)
        setBusy(previous => ({ ...previous, [role]: false }))
        void reload()
      }
    }
  }, [call, onError, reload])
  return { status, setStatus, error, busy, refreshing, reload, control }
}
