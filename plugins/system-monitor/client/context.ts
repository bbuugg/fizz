import { createContext, useContext } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'

export { cn } from '@fizz/plugin-sdk/utils'

export const MonitorContext = createContext<PluginClientRenderContext | null>(null)
export function useMonitor() {
  const ctx = useContext(MonitorContext)
  if (!ctx) throw new Error('Missing system monitor context')
  return ctx
}
export function useT() { return useMonitor().i18n.t }
