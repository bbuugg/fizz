/** EmulatorJS 设置快照的宿主 localStorage 持久化与「是否仍为默认映射」判断。 */
import { matchesDefaultControls, type EmulatorControllers } from '../controls'

const STORAGE_PREFIX = 'fizz.multi-emulator.ejs-storage.'
const MAX_ENTRY_CHARS = 512 * 1024

export interface FrameStorageRecord {
  entries: Record<string, string>
  /** true = 用户改过该游戏自己的按键/手柄映射，插件级默认值不再覆盖它 */
  customized: boolean
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function storageKey(id: string): string {
  return STORAGE_PREFIX + id
}

export function sanitizeFrameEntries(entries: unknown): Record<string, string> {
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return {}
  const clean: Record<string, string> = {}
  let size = 0
  for (const [key, value] of Object.entries(entries)) {
    if (!key.startsWith('ejs-') || typeof value !== 'string') continue
    size += key.length + value.length
    if (size > MAX_ENTRY_CHARS) return {}
    clean[key] = value
  }
  return clean
}

function gameControlSettings(entries: Record<string, string>): unknown {
  for (const [key, value] of Object.entries(entries)) {
    if (key === 'ejs-settings' || !key.startsWith('ejs-') || !key.endsWith('-settings')) continue
    try {
      const parsed = JSON.parse(value) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      const controls = (parsed as Record<string, unknown>).controlSettings
      if (controls && typeof controls === 'object' && !Array.isArray(controls)) return controls
    } catch { /* 损坏的快照当作没有单游戏配置 */ }
  }
  return undefined
}

export function readFrameStorage(storage: StorageLike | null | undefined, id: string): FrameStorageRecord {
  if (!storage) return { entries: {}, customized: false }
  try {
    const raw = storage.getItem(storageKey(id))
    if (!raw) return { entries: {}, customized: false }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { entries: {}, customized: false }
    const record = parsed as Record<string, unknown>
    if ('entries' in record) {
      return { entries: sanitizeFrameEntries(record.entries), customized: record.customized === true }
    }
    // 旧版本直接存 entries：无法判断是否用户改过，保守保留原配置。
    const entries = sanitizeFrameEntries(parsed)
    return { entries, customized: Object.keys(entries).length > 0 }
  } catch {
    return { entries: {}, customized: false }
  }
}

export function writeFrameStorage(
  storage: StorageLike | null | undefined,
  id: string,
  entries: Record<string, string>,
  customized: boolean
): void {
  if (!storage) return
  try {
    storage.setItem(storageKey(id), JSON.stringify({
      entries: sanitizeFrameEntries(entries),
      customized
    }))
  } catch { /* 浏览器禁用本地存储时仅当前会话有效 */ }
}

/**
 * 启动前按优先级准备 iframe 的快照：
 * 未自定义过的游戏沿用插件级默认映射；改过的游戏保留自己的 controlSettings。
 */
export function prepareBootEntries(record: FrameStorageRecord, controllers: EmulatorControllers): Record<string, string> {
  const entries = { ...record.entries }
  if (record.customized) return entries
  for (const key of Object.keys(entries)) {
    if (key === 'ejs-settings' || !key.startsWith('ejs-') || !key.endsWith('-settings')) continue
    try {
      const parsed = JSON.parse(entries[key]!) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      const data = parsed as Record<string, unknown>
      if (!data.controlSettings || typeof data.controlSettings !== 'object' || Array.isArray(data.controlSettings)) continue
      const existing = data.controlSettings as Record<string, unknown>
      const existingPlayer = existing['0']
      if (existingPlayer && typeof existingPlayer === 'object' && !Array.isArray(existingPlayer) &&
          Object.keys(existingPlayer).length > 0) {
        // 保留 EmulatorJS 按平台裁剪过的槽位集合，只把已有的槽位更新为新默认值。
        const merged: Record<string, unknown> = { ...(existingPlayer as Record<string, unknown>) }
        for (const [id, entry] of Object.entries(controllers['0'] ?? {})) {
          if (Object.prototype.hasOwnProperty.call(merged, id)) merged[id] = entry
        }
        data.controlSettings = { ...existing, '0': merged }
      } else {
        data.controlSettings = controllers
      }
      entries[key] = JSON.stringify(data)
    } catch { /* 保留原始快照 */ }
  }
  return entries
}

/** 收到 iframe 上报的新快照后，判断它是否已经偏离了本次注入的默认映射。 */
export function isFrameStorageCustomized(entries: Record<string, string>, controllers: EmulatorControllers): boolean {
  const controls = gameControlSettings(entries)
  if (controls === undefined) return false
  return !matchesDefaultControls(controls, controllers)
}
