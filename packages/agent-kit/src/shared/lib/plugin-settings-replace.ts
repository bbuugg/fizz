/**
 * 自定义设置面接管自动表单（`replacesSettings`）的纯计算与保存同步。
 *
 * - `true` 整页接管；`string[]` 按字段 id 部分接管；多个 settings 面的数组取并集。
 * - 被接管字段只是不画进自动分组，仍留在完整 `settings` 里供 `dependsOn` 联动解析。
 * - 保存通知用于让「自定义面里的 Field」与「宿主自动表单」互相看到对方刚改的值。
 */
export interface SettingsReplacementSurface {
  pluginId: string
  placement?: string
  replacesSettings?: boolean | string[]
}

export interface SettingsReplacement {
  /** 是否存在 `replacesSettings: true` 的面（整页接管） */
  full: boolean
  /** 数组形式接管的字段 id 并集 */
  fieldIds: ReadonlySet<string>
}

export function resolveSettingsReplacement(
  surfaces: readonly SettingsReplacementSurface[],
  pluginId: string
): SettingsReplacement {
  let full = false
  const fieldIds = new Set<string>()
  for (const surface of surfaces) {
    if (surface.pluginId !== pluginId || surface.placement !== 'settings') continue
    if (surface.replacesSettings === true) full = true
    if (Array.isArray(surface.replacesSettings)) {
      for (const id of surface.replacesSettings) {
        if (typeof id === 'string' && id) fieldIds.add(id)
      }
    }
  }
  return { full, fieldIds }
}

export function isSettingTakenOver(itemId: string, replacement: SettingsReplacement): boolean {
  return replacement.full || replacement.fieldIds.has(itemId)
}

/** 按分组聚合未被接管的自动表单项；某分组全被接管时该分组不再出现在列表里 */
export function groupAutoPluginSettings<T extends { id: string; section?: string }>(
  settings: readonly T[],
  defaultSection: string,
  replacement: SettingsReplacement
): Array<[string, T[]]> {
  const map = new Map<string, T[]>()
  for (const item of settings) {
    if (isSettingTakenOver(item.id, replacement)) continue
    const key = item.section?.trim() || defaultSection
    const list = map.get(key)
    if (list) list.push(item)
    else map.set(key, [item])
  }
  return [...map.entries()]
}

const savedListeners = new Map<string, Set<{ listener: (source?: object) => void; token?: object }>>()

/** 订阅某插件设置项已保存（source 等于订阅方传入的 token 时跳过，避免自己保存触发的重复拉取） */
export function subscribePluginSettingsSaved(
  pluginId: string,
  listener: (source?: object) => void,
  token?: object
): () => void {
  let set = savedListeners.get(pluginId)
  if (!set) {
    set = new Set()
    savedListeners.set(pluginId, set)
  }
  const entry = { listener, token }
  set.add(entry)
  return () => {
    set.delete(entry)
    if (set.size === 0 && savedListeners.get(pluginId) === set) savedListeners.delete(pluginId)
  }
}

export function notifyPluginSettingsSaved(pluginId: string, source?: object): void {
  const set = savedListeners.get(pluginId)
  if (!set) return
  for (const entry of [...set]) {
    if (entry.token !== undefined && entry.token === source) continue
    entry.listener(source)
  }
}
