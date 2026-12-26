export type RelayMode = 'auto' | 'openai-billing' | 'one-api' | 'new-api'

export interface UsageSettings {
  refreshIntervalMs: number
  showLocal: boolean
  currency: string
  priceRules: Record<string, string>
  deepseekKey: string
  moonshotKey: string
  moonshotBaseUrl: string
  siliconflowKey: string
  siliconflowBaseUrl: string
  openrouterKey: string
  openaiAdminKey: string
  openaiOrgId: string
  anthropicAdminKey: string
  relayName: string
  relayBaseUrl: string
  relayToken: string
  relayUserId: string
  relayMode: RelayMode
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

function priceRules(config: RawConfig): Record<string, string> {
  let raw = config.priceRules
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      return {}
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim()) out[key] = value.trim()
  }
  return out
}

function relayMode(config: RawConfig): RelayMode {
  const value = str(config, 'relayMode', 'auto')
  if (value === 'openai-billing' || value === 'one-api' || value === 'new-api') return value
  return 'auto'
}

export function parseSettings(config: RawConfig = {}): UsageSettings {
  const refreshSec = int(config, 'refreshInterval', 300, 30, 3600)
  return {
    refreshIntervalMs: refreshSec * 1000,
    showLocal: bool(config, 'showLocal', true),
    currency: str(config, 'currency', '¥') || '¥',
    priceRules: priceRules(config),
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
    relayName: str(config, 'relayName', '中转站') || '中转站',
    relayBaseUrl: str(config, 'relayBaseUrl'),
    relayToken: str(config, 'relayToken'),
    relayUserId: str(config, 'relayUserId'),
    relayMode: relayMode(config),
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
    settings.relayToken,
    settings.copilotToken
  ].filter((v) => v.length > 0)
}
