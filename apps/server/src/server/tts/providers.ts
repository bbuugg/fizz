/**
 * 语音合成服务（provider）注册表：发现全局插件 → 挂载一遍 → 收集 `ctx.tts.register()`。
 *
 * 与 `speech/providers.ts` 同一套结构：后台把结果算成内存快照，读取时按插件源码 / 设置值
 * 指纹刷新；只收集全局插件（内置 + 用户级）。插件安装 / 卸载 / 启停 / 保存设置后调用
 * `invalidateTtsProviders()` 作废快照并取消进行中的合成请求。
 */

import type { TtsProviderRegistration, UiSettingItem } from '@fizz/plugin'
import {
  TTS_AUTO_PROVIDER_ID,
  TTS_MAX_TEXT_CHARS,
  pluginTtsProviderId,
  type TtsProviderCapabilities,
  type TtsProviderInfo,
  type TtsProviderSetting,
  type TtsProvidersResult
} from '@fizz/contracts'
import { appLog } from '@fizz/workspace'
import { activates, discoverServerPlugins, pluginFingerprint } from '../plugin-roots'
import { domain } from '../state'
import { cancelAllActiveTtsRequests } from './active'
import { getPluginRuntime } from '../plugin-runtime'

const LOG_SCOPE = 'tts'

/** 一个已注册的语音合成服务（快照项） */
export interface RegisteredTtsProvider {
  /** 完整 id：`plugin:<pluginId>:<插件内 id>` */
  id: string
  localId: string
  pluginId: string
  pluginName: string
  registration: TtsProviderRegistration
  settings: TtsProviderSetting[]
}

interface Snapshot {
  providers: RegisteredTtsProvider[]
  errors: string[]
}

let snapshot: Snapshot = { providers: [], errors: [] }
let appliedFingerprint: string | null = null
let pending: Promise<void> | null = null

function errorText(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err)
}

function toProviderSettings(pluginId: string, items: UiSettingItem[]): TtsProviderSetting[] {
  const { values, secretIds } = domain.pluginSettingStates(pluginId)
  const secrets = new Set(secretIds)
  return items.map((item) => {
    if (item.secret) return { ...item, hasValue: secrets.has(item.id) }
    const value = values[item.id]
    return value === undefined ? { ...item } : { ...item, value }
  })
}

function toCapabilities(reg: TtsProviderRegistration): TtsProviderCapabilities {
  const caps = reg.capabilities
  const maxTextChars =
    typeof caps?.maxTextChars === 'number' &&
    Number.isFinite(caps.maxTextChars) &&
    caps.maxTextChars > 0
      ? Math.floor(caps.maxTextChars)
      : TTS_MAX_TEXT_CHARS
  const formats = Array.isArray(caps?.formats)
    ? caps.formats.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    : []
  return {
    streaming: caps?.streaming === true,
    formats: formats.length > 0 ? formats : ['mp3'],
    languages: caps?.languages ?? 'auto',
    maxTextChars
  }
}

/** 重建语音合成服务快照（指纹没变时直接返回）。 */
export async function refreshTtsProviders(): Promise<void> {
  if (pending) return pending
  const task = (async () => {
    const descriptors = await discoverServerPlugins()
    const enabled = descriptors.filter((d) => activates(d, 'onTts'))
    const fingerprint = await pluginFingerprint(enabled)
    if (fingerprint === appliedFingerprint) return

    const providers: RegisteredTtsProvider[] = []
    const errors: string[] = []
    for (const descriptor of enabled) {
      try {
        const runtime = await getPluginRuntime(descriptor)
        const regs = runtime.tts.list()
        if (!regs.length) continue
        const settings = toProviderSettings(descriptor.id, descriptor.manifest.settings ?? [])
        for (const reg of regs) {
          providers.push({
            id: pluginTtsProviderId(descriptor.id, reg.id),
            localId: reg.id,
            pluginId: descriptor.id,
            pluginName: descriptor.name,
            registration: {
              ...reg,
              synthesize: async (options, host) => {
                const currentRuntime = await getPluginRuntime(descriptor)
                const current = currentRuntime.tts.get(reg.id)
                if (!current) throw new Error('语音合成插件未注册这个 provider')
                return current.synthesize(options, host)
              },
              ...(reg.test
                ? {
                    test: async (host) => {
                      const currentRuntime = await getPluginRuntime(descriptor)
                      return currentRuntime.tts.get(reg.id)?.test?.(host)
                    }
                  }
                : {})
            },
            settings
          })
        }
      } catch (err) {
        errors.push(`${descriptor.name}：${err instanceof Error ? err.message : String(err)}`)
        console.warn(`[tts] 插件挂载失败（已跳过）：${descriptor.id}`, err)
        appLog.warn(LOG_SCOPE, `插件挂载失败（已跳过）：${descriptor.id}`, errorText(err))
      }
    }
    snapshot = { providers, errors }
    appliedFingerprint = fingerprint
  })().finally(() => {
    pending = null
  })
  pending = task
  return task
}

/** 作废快照：安装 / 卸载 / 启停 / 保存插件设置后调用 */
export function invalidateTtsProviders(pluginId?: string): void {
  appliedFingerprint = null
  void cancelAllActiveTtsRequests('语音合成服务配置已变更', pluginId)
}

/** 快照里的 provider（刷新后取） */
export async function getTtsProvider(id: string): Promise<RegisteredTtsProvider | null> {
  await refreshTtsProviders()
  return snapshot.providers.find((item) => item.id === id) ?? null
}

/** 快照里的全部 provider（刷新后取） */
export async function getRegisteredTtsProviders(): Promise<RegisteredTtsProvider[]> {
  await refreshTtsProviders()
  return snapshot.providers
}

function toInfo(provider: RegisteredTtsProvider): TtsProviderInfo {
  const { registration: reg } = provider
  return {
    id: provider.id,
    name: reg.name,
    ...(reg.description ? { description: reg.description } : {}),
    pluginId: provider.pluginId,
    pluginName: provider.pluginName,
    capabilities: toCapabilities(reg),
    configured: reg.configured !== false,
    ...(reg.missingReason ? { missingReason: reg.missingReason } : {}),
    settings: provider.settings
  }
}

/** `GET /api/tts/providers`：设置页判断「能用哪个合成服务」的全部依据 */
export async function listTtsProviders(): Promise<TtsProvidersResult> {
  await refreshTtsProviders()
  const activeId = domain.getPrefs()['fizz.agent.ttsProvider'] || TTS_AUTO_PROVIDER_ID
  return {
    providers: snapshot.providers.map(toInfo),
    activeId,
    errors: [...snapshot.errors]
  }
}
