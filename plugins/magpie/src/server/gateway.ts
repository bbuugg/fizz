/** 从 magpie 网关的 /v1/models 拉取模型清单并映射成 Fizz 的模型条目。 */
import { setTimeout as delay } from 'node:timers/promises'
import type { AiModelEntry } from '@fizz/workspace/model-settings'

interface GatewayModel {
  id?: unknown
  display_name?: unknown
  magpie_label?: unknown
  context_window?: unknown
  context_length?: unknown
  max_output_tokens?: unknown
  tool_call?: unknown
  reasoning?: unknown
  supported_parameters?: unknown
  modalities?: { input?: unknown }
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

function toEntry(raw: GatewayModel): AiModelEntry | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!id) return null
  const name = typeof raw.display_name === 'string' && raw.display_name.trim()
    ? raw.display_name.trim()
    : typeof raw.magpie_label === 'string' && raw.magpie_label.trim() ? raw.magpie_label.trim() : undefined
  const inputs = Array.isArray(raw.modalities?.input) ? raw.modalities.input : null
  const params = Array.isArray(raw.supported_parameters) ? raw.supported_parameters : null
  const settings: AiModelEntry['settings'] = {}
  if (inputs) settings.imageInput = inputs.includes('image')
  if (raw.tool_call === false || (params && !params.includes('tools'))) settings.toolCall = false
  if (raw.reasoning === false) settings.reasoning = false
  return {
    id,
    ...(name ? { name } : {}),
    ...(positive(raw.context_window ?? raw.context_length)
      ? { contextWindow: positive(raw.context_window ?? raw.context_length) } : {}),
    ...(Object.keys(settings).length ? { settings } : {})
  }
}

export async function fetchGatewayModels(baseURL: string, signal?: AbortSignal): Promise<AiModelEntry[]> {
  // baseURL 已是 http://127.0.0.1:<port>/v1，这里只补 /models。
  const response = await fetch(`${baseURL}/models`, {
    signal: signal ?? AbortSignal.timeout(5_000),
    headers: { Authorization: 'Bearer magpie', Accept: 'application/json' }
  })
  if (!response.ok) throw new Error(`/v1/models ${response.status} ${response.statusText}`)
  const data = await response.json() as { data?: unknown }
  if (!Array.isArray(data.data)) throw new Error('/v1/models 返回格式无效')
  const seen = new Set<string>()
  const models: AiModelEntry[] = []
  for (const item of data.data) {
    if (!item || typeof item !== 'object') continue
    const entry = toEntry(item as GatewayModel)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    models.push(entry)
  }
  return models
}

/** 总预算、单次请求超时和外部取消同时生效（退避等待也可取消）。 */
export async function waitForGateway(baseURL: string, timeoutMs = 8_000, signal?: AbortSignal): Promise<AiModelEntry[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('等待 Magpie 网关就绪超时')), timeoutMs)
  const budget = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  try {
    for (;;) {
      budget.throwIfAborted()
      try {
        return await fetchGatewayModels(baseURL, AbortSignal.any([budget, AbortSignal.timeout(2_000)]))
      } catch (error) {
        budget.throwIfAborted()
        await delay(250, undefined, { signal: budget }).catch(error => { budget.throwIfAborted(); throw error })
      }
    }
  } finally { clearTimeout(timer) }
}
