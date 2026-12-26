import type { UsageSettings } from '../settings'
import { fetchAnthropicAdmin } from './anthropic'
import { fetchDeepSeek, fetchMoonshot, fetchOpenRouter, fetchSiliconFlow } from './balance'
import { fetchClaudeCode } from './claude-code'
import { fetchCodex } from './codex'
import { fetchCopilot } from './copilot'
import { fetchGemini } from './gemini'
import { localProvider } from './local'
import { fetchOpenAIAdmin } from './openai'
import { fetchRelay } from './relay'
import type { PluginCtx, ProviderAdapter } from './types'

export function buildProviders(ctx: PluginCtx, settings: UsageSettings): ProviderAdapter[] {
  const list: ProviderAdapter[] = []

  if (settings.showLocal) list.push(localProvider(ctx, settings))

  if (settings.deepseekKey) {
    list.push({
      id: 'deepseek',
      name: 'DeepSeek',
      kind: 'balance',
      fetch: () => fetchDeepSeek(settings.deepseekKey)
    })
  }
  if (settings.moonshotKey) {
    list.push({
      id: 'moonshot',
      name: 'Moonshot / Kimi',
      kind: 'balance',
      fetch: () => fetchMoonshot(settings.moonshotKey, settings.moonshotBaseUrl)
    })
  }
  if (settings.siliconflowKey) {
    list.push({
      id: 'siliconflow',
      name: 'SiliconFlow',
      kind: 'balance',
      fetch: () => fetchSiliconFlow(settings.siliconflowKey, settings.siliconflowBaseUrl)
    })
  }
  if (settings.openrouterKey) {
    list.push({
      id: 'openrouter',
      name: 'OpenRouter',
      kind: 'balance',
      fetch: () => fetchOpenRouter(settings.openrouterKey)
    })
  }
  if (settings.relayBaseUrl && settings.relayToken) {
    list.push({
      id: 'relay',
      name: settings.relayName || '中转站',
      kind: 'balance',
      fetch: (now) =>
        fetchRelay(settings.relayBaseUrl, settings.relayToken, settings.relayUserId, settings.relayMode, now)
    })
  }
  if (settings.openaiAdminKey) {
    list.push({
      id: 'openai',
      name: 'OpenAI',
      kind: 'balance',
      fetch: (now) => fetchOpenAIAdmin(settings.openaiAdminKey, settings.openaiOrgId, now)
    })
  }
  if (settings.anthropicAdminKey) {
    list.push({
      id: 'anthropic',
      name: 'Anthropic',
      kind: 'balance',
      fetch: (now) => fetchAnthropicAdmin(settings.anthropicAdminKey, now)
    })
  }

  if (settings.claudeCodeEnabled) {
    list.push({
      id: 'claude-code',
      name: 'Claude Code',
      kind: 'quota',
      fetch: (now) => fetchClaudeCode(settings, now)
    })
  }
  if (settings.codexEnabled) {
    list.push({
      id: 'codex',
      name: 'Codex',
      kind: 'quota',
      fetch: (now) => fetchCodex(settings, now)
    })
  }
  if (settings.copilotEnabled) {
    list.push({
      id: 'copilot',
      name: 'GitHub Copilot',
      kind: 'quota',
      fetch: () => fetchCopilot(settings)
    })
  }
  if (settings.geminiEnabled) {
    list.push({
      id: 'gemini',
      name: 'Gemini CLI',
      kind: 'quota',
      fetch: (now) => fetchGemini(settings, now)
    })
  }

  return list
}
