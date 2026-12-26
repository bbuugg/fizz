import * as React from 'react'
import type { UsageSnapshot } from '../shared/types'
import type { Translate } from './format'

export interface PluginSettingItem {
  id: string
  title?: string
  description?: string
  type: string
  secret?: boolean
  value?: unknown
  hasValue?: boolean
  placeholder?: string
  options?: Array<{ label: string; value: string }>
  default?: unknown
}

export interface ClientContext {
  i18n: { t: Translate; language?: string }
  rpc: <T = unknown>(method: string, payload?: unknown) => Promise<T>
  openPluginSettings: () => void
  notify: {
    success: (message: string) => void
    error: (message: string) => void
    info: (message: string) => void
    warning: (message: string) => void
  }
  pluginSettings?: {
    load: () => Promise<PluginSettingItem[]>
    save: (patch: Record<string, unknown>) => Promise<void>
  }
  confirm?: (options: {
    title: string
    description?: string
    confirmLabel?: string
    destructive?: boolean
  }) => Promise<boolean>
}

export interface UsageState {
  data: UsageSnapshot | null
  loading: boolean
  failed: boolean
  load: (force?: boolean) => Promise<void>
}

export function useUsage(ctx: ClientContext): UsageState {
  const rpcRef = React.useRef(ctx.rpc)
  rpcRef.current = ctx.rpc
  const [data, setData] = React.useState<UsageSnapshot | null>(null)
  const [loading, setLoading] = React.useState(true)
  const notifyRef = React.useRef(ctx.notify)
  notifyRef.current = ctx.notify
  const [failed, setFailed] = React.useState(false)
  const seqRef = React.useRef(0)

  const load = React.useCallback(async (force = false, background = false) => {
    const seq = ++seqRef.current
    setLoading(true)
    try {
      const snapshot = await rpcRef.current<UsageSnapshot>('usage', { force })
      if (seq !== seqRef.current) return
      setData(snapshot)
      setFailed(false)
    } catch (err) {
      if (seq !== seqRef.current) return
      setFailed(true)
      if (!background) notifyRef.current.error(err instanceof Error ? err.message : String(err))
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void load(false, true)
    return () => { seqRef.current++ }
  }, [load])

  const intervalMs = data?.refreshIntervalMs ?? 300_000
  React.useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void load(false, true)
    }, intervalMs)
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') void load(false, true)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [intervalMs, load])

  return { data, loading, failed, load }
}

export function useNow(intervalMs = 30_000, active = true): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs, active])
  return now
}
