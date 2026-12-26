export type RelayMode = 'auto' | 'openai-billing' | 'one-api' | 'new-api'

export interface RelayConfig {
  id: string
  name: string
  baseUrl: string
  token: string
  userId: string
  mode: RelayMode
}

export interface UsageSettings {
  refreshIntervalMs: number
  deepseekKey: string
  moonshotKey: string
  moonshotBaseUrl: string
  siliconflowKey: string
  siliconflowBaseUrl: string
  openrouterKey: string
  openaiAdminKey: string
  openaiOrgId: string
  anthropicAdminKey: string
  relays: RelayConfig[]
  claudeCodeEnabled: boolean
  claudeCodeCredPath: string
  codexEnabled: boolean
  codexAuthPath: string
  copilotEnabled: boolean
  copilotToken: string
  copilotTokenPath: string
  geminiEnabled: boolean
  geminiCredPath: string
  geminiProjectId: string
}

type RawConfig = Record<string, unknown>

function str(config: RawConfig, key: string, fallback = ''): string {
  const value = config[key]
  return typeof value === 'string' ? value.trim() : fallback
}

function bool(config: RawConfig, key: string, fallback: boolean): boolean {
  const value = config[key]
  return typeof value === 'boolean' ? value : fallback
}

function int(config: RawConfig, key: string, fallback: number, min: number, max: number): number {
  const value = config[key]
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(min, Math.min(max, Math.round(parsed)))
}

function parseRelayMode(value: string | undefined): RelayMode {
  const mode = (value ?? '').trim().toLowerCase()
  if (mode === 'openai-billing' || mode === 'one-api' || mode === 'new-api') return mode
  return 'auto'
}

/**
 * 一条中转站配置：`站点地址 | Token | 用户 ID（可选） | 查询方式（可选）`。
 * 键（名称）由调用方给；缺地址或 Token 的条目忽略。
 */
function parseRelayEntry(name: string, raw: string): Omit<RelayConfig, 'id'> | null {
  const [baseUrl = '', token = '', userId = '', modeRaw = ''] = raw.split('|').map((part) => part.trim())
  if (!baseUrl || !token) return null
  return {
    name: name.trim() || '中转站',
    baseUrl,
    token,
    userId,
    mode: parseRelayMode(modeRaw)
  }
}

function parseObject(raw: unknown): Record<string, unknown> | null {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function parseStringRecord(raw: unknown): Record<string, string> {
  const obj = parseObject(raw)
  if (!obj) return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string') out[key] = value
  }
  return out
}

/**
 * 解析中转站列表：
 * - 新结构：`relayList` 存非密钥元数据（id / 名称 / 地址 / 用户 ID / 查询方式），
 *   `relayTokens` 是加密 keyvalue（id → Token），两者按 id 合并；
 * - 兼容上一版加密 `relays` keyvalue（名称 → `地址 | Token | 用户 ID | 方式`）；
 * - 兼容最初单中转站字段，避免升级后已有配置直接失效。
 */
function parseRelays(config: RawConfig): RelayConfig[] {
  const tokens = parseStringRecord(config.relayTokens)
  const rawList = config.relayList
  let list: unknown = rawList
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      list = null
    }
  }
  const out: RelayConfig[] = []
  if (Array.isArray(list)) {
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const rec = item as Record<string, unknown>
      const id = typeof rec.id === 'string' ? rec.id.trim() : ''
      const baseUrl = typeof rec.baseUrl === 'string' ? rec.baseUrl.trim() : ''
      const token = id ? (tokens[id] ?? '').trim() : ''
      if (!id || !baseUrl || !token) continue
      out.push({
        id,
        name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : '中转站',
        baseUrl,
        token,
        userId: typeof rec.userId === 'string' ? rec.userId.trim() : '',
        mode: parseRelayMode(typeof rec.mode === 'string' ? rec.mode : '')
      })
    }
  }
  if (out.length === 0) {
    const legacyMap = parseObject(config.relays)
    if (legacyMap) {
      let index = 0
      for (const [name, value] of Object.entries(legacyMap)) {
        if (typeof value !== 'string') continue
        const relay = parseRelayEntry(name, value)
        if (relay) out.push({ ...relay, id: `legacy-${index++}` })
      }
    }
  }
  if (out.length === 0) {
    const legacy = parseRelayEntry(
      str(config, 'relayName', '中转站') || '中转站',
      [
        str(config, 'relayBaseUrl'),
        str(config, 'relayToken'),
        str(config, 'relayUserId'),
        str(config, 'relayMode')
      ].join('|')
    )
    if (legacy) out.push({ ...legacy, id: 'legacy-0' })
  }
  return out
}

export function parseSettings(config: RawConfig = {}): UsageSettings {
  const refreshSec = int(config, 'refreshInterval', 300, 30, 3600)
  return {
    refreshIntervalMs: refreshSec * 1000,
    deepseekKey: str(config, 'deepseekKey'),
    moonshotKey: str(config, 'moonshotKey'),
    moonshotBaseUrl: str(config, 'moonshotBaseUrl', 'https://api.moonshot.cn') || 'https://api.moonshot.cn',
    siliconflowKey: str(config, 'siliconflowKey'),
    siliconflowBaseUrl:
      str(config, 'siliconflowBaseUrl', 'https://api.siliconflow.cn') || 'https://api.siliconflow.cn',
    openrouterKey: str(config, 'openrouterKey'),
    openaiAdminKey: str(config, 'openaiAdminKey'),
    openaiOrgId: str(config, 'openaiOrgId'),
    anthropicAdminKey: str(config, 'anthropicAdminKey'),
    relays: parseRelays(config),
    claudeCodeEnabled: bool(config, 'claudeCodeEnabled', true),
    claudeCodeCredPath: str(config, 'claudeCodeCredPath'),
    codexEnabled: bool(config, 'codexEnabled', true),
    codexAuthPath: str(config, 'codexAuthPath'),
    copilotEnabled: bool(config, 'copilotEnabled', true),
    copilotToken: str(config, 'copilotToken'),
    copilotTokenPath: str(config, 'copilotTokenPath'),
    geminiEnabled: bool(config, 'geminiEnabled', true),
    geminiCredPath: str(config, 'geminiCredPath'),
    geminiProjectId: str(config, 'geminiProjectId')
  }
}

export function collectSecrets(settings: UsageSettings): string[] {
  return [
    settings.deepseekKey,
    settings.moonshotKey,
    settings.siliconflowKey,
    settings.openrouterKey,
    settings.openaiAdminKey,
    settings.anthropicAdminKey,
    settings.copilotToken,
    ...settings.relays.map((relay) => relay.token)
  ].filter((v) => v.length > 0)
}
