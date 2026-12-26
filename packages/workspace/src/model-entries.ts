/**
 * 模型清单归一化：每个条目只保留 `{ id, name?, contextWindow?, settings? }`。
 *
 * 丢空 id / 重复 id（保留首次出现）、非正窗口、坏字段 —— 手改坏了一个值不该让整份
 * 配置存不下去 / 读不出来。旧格式（`models: string[]` + 两张 map）**不再兼容**。
 *
 * 独立成文件：`store.ts` / `domain.ts` 与数据导入导出 (`transfer.ts`) 共用同一份收敛规则。
 */
import type { AiModelEntry, AiModelSettings } from '@fizz/contracts/types'

export function normalizeModelEntries(raw: unknown): AiModelEntry[] {
  if (!Array.isArray(raw)) return []
  const out: AiModelEntry[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const value = item as Record<string, unknown>
    const id = typeof value.id === 'string' ? value.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const entry: AiModelEntry = { id }
    const name = typeof value.name === 'string' ? value.name.trim() : ''
    if (name) entry.name = name
    const window = value.contextWindow
    if (typeof window === 'number' && Number.isFinite(window) && window > 0) {
      entry.contextWindow = Math.floor(window)
    }
    const settings = normalizeModelSettings(value.settings)
    if (settings) entry.settings = settings
    out.push(entry)
  }
  return out
}

/**
 * 归一化单个模型的进阶设置：布尔项只保留**显式 false**（缺省 true 不落盘，数据文件
 * 保持精简）；坏值 / 空对象归一成「没有」。
 */
export function normalizeModelSettings(raw: unknown): AiModelSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const value = raw as Record<string, unknown>
  const entry: AiModelSettings = {}
  const tokens = value.maxOutputTokens
  if (typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0) {
    entry.maxOutputTokens = Math.floor(tokens)
  }
  if (value.toolCall === false) entry.toolCall = false
  if (value.imageInput === false) entry.imageInput = false
  if (value.reasoning === false) entry.reasoning = false
  if (value.apiStyle === 'chat-completions' || value.apiStyle === 'responses') {
    entry.apiStyle = value.apiStyle
  }
  return Object.keys(entry).length ? entry : undefined
}
