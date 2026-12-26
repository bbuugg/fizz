/** 已有变量只把名字放进表单，值留空表示沿用。 */
export interface AgentEnvRow {
  key: string
  value: string
  saved: boolean
}

export function savedEnvRows(keys: string[]): AgentEnvRow[] {
  return keys.map((key) => ({ key, value: '', saved: true }))
}

function envEntries(rows: AgentEnvRow[]): Map<string, string> | null {
  const entries = new Map<string, string>()
  for (const row of rows) {
    const key = row.key.trim()
    if (!key || key.includes('=') || entries.has(key) || (!row.saved && !row.value)) return null
    entries.set(key, row.value)
  }
  return entries
}

/** CLI 只提交变更：留空跳过，删除用 null。 */
export function cliEnvChanges(rows: AgentEnvRow[], savedKeys: string[]): Record<string, string | null> | null {
  const entries = envEntries(rows)
  if (!entries) return null
  const changes = new Map<string, string | null>()
  for (const key of savedKeys) if (!entries.has(key)) changes.set(key, null)
  for (const [key, value] of entries) if (value) changes.set(key, value)
  return Object.fromEntries(changes)
}

/** ACP 替换整张表：补回没改的值，删除最后一行时明确提交 {}。 */
export function acpEnvValues(rows: AgentEnvRow[], saved?: Record<string, string>): Record<string, string> | null {
  const entries = envEntries(rows)
  if (!entries) return null
  for (const [key, value] of entries) {
    if (value) continue
    if (!saved || !Object.hasOwn(saved, key)) return null
    entries.set(key, saved[key])
  }
  return Object.fromEntries(entries)
}
