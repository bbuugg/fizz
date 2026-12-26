/** 显式默认打开方式：复用现有偏好同步；不保存按 priority 自动选中的结果。 */
import { useMemo, useSyncExternalStore } from 'react'
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { normalizeFileOpenerDefaults, type FileOpenerPreference } from '@fizz/contracts'
import { writePref } from './prefs-sync'

const KEY = 'fizz.web.fileOpenerDefaults'
const listeners = new Set<() => void>()
const notify = () => { for (const listener of listeners) listener() }
function snapshot(): string {
  try { return localStorage.getItem(KEY) ?? '{}' } catch { return '{}' }
}
export function subscribeFileOpenerDefaults(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function getFileOpenerDefaults(): Record<string, FileOpenerPreference> {
  return normalizeFileOpenerDefaults(snapshot())
}
function save(value: Record<string, FileOpenerPreference>): void {
  writePref(KEY, JSON.stringify(value))
  notify()
}
export function setDefaultFileOpener(extension: string, opener: PluginFileOpenerView | null): void {
  const ext = extension.toLowerCase().replace(/^\./, '')
  if (!/^[a-z0-9][a-z0-9_+-]{0,31}$/.test(ext)) return
  if (opener && !opener.extensions.some(e => e.toLowerCase() === ext)) return
  const next = getFileOpenerDefaults()
  if (opener) next[ext] = { pluginId: opener.pluginId, id: opener.id }
  else delete next[ext]
  save(next)
}
/** 仅在服务端已成功下发完整注册表后调用，不能用加载中的空表清理。 */
export function pruneFileOpenerDefaults(openers: readonly PluginFileOpenerView[]): void {
  const next = getFileOpenerDefaults()
  let changed = false
  for (const [ext, pref] of Object.entries(next)) {
    if (openers.some(o => o.pluginId === pref.pluginId && o.id === pref.id && o.extensions.includes(ext))) continue
    delete next[ext]
    changed = true
  }
  if (changed) save(next)
}
export function useFileOpenerDefaults(): Record<string, FileOpenerPreference> {
  const raw = useSyncExternalStore(subscribeFileOpenerDefaults, snapshot, () => '{}')
  return useMemo(() => normalizeFileOpenerDefaults(raw), [raw])
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === null || event.key === KEY) notify()
  })
}
