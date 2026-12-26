/**
 * 语音识别服务（provider）注册表：**发现全局插件 → 挂载一遍 → 收集 `ctx.speech.register()`**。
 *
 * ## 为什么需要这一层
 *
 * 语音输入不再内置本地模型，服务端识别能力全部来自插件（内置 / 用户级）。插件的发现与
 * apply 是异步的，而 WS 会话开始时要同步决定「用哪个 provider」；和 `plugin-models.ts`
 * 一样，后台把结果算成内存快照，读的时候同步取。
 *
 * ## 作用域：只收集**全局**插件（内置 + 用户级）
 *
 * 语音识别服务是全局的（设置页、输入框都按全局口径选），项目级插件注册的 provider
 * 不会出现在清单里、也不参与转写（与 `ctx.models` 同一取舍）。
 *
 * ## 刷新时机
 *
 * - 服务端启动（`background.ts`）；
 * - `GET /api/speech/providers`、`POST /api/speech/providers/:id/test`、WS 开始转写；
 * - 插件安装 / 卸载 / 启停 / 保存设置后调用 `invalidateSpeechProviders()` 清指纹，
 *   下一次读即重建（同时取消进行中的会话 —— 旧凭据不该继续用）。
 *
 * 指纹 = 插件目录源码 + 设置值（含密钥密文），由 `pluginFingerprint` 统一计算。
 */

import type { SpeechProviderRegistration, UiSettingItem } from '@fizz/plugin'
import {
  SPEECH_AUTO_PROVIDER_ID,
  SPEECH_MAX_DURATION_SECONDS,
  pluginSpeechProviderId,
  type SpeechProviderCapabilities,
  type SpeechProviderInfo,
  type SpeechProviderSetting,
  type SpeechProvidersResult
} from '@fizz/contracts'
import { appLog } from '@fizz/workspace'
import { activates, discoverServerPlugins, pluginFingerprint } from '../plugin-roots'
import { domain } from '../state'
import { cancelAllActiveSpeechSessions } from './active'
import { getPluginRuntime } from '../plugin-runtime'

const LOG_SCOPE = 'speech'

/** 一个已注册的语音识别服务（快照项） */
export interface RegisteredSpeechProvider {
  /** 完整 id：`plugin:<pluginId>:<插件内 id>` */
  id: string
  localId: string
  pluginId: string
  pluginName: string
  registration: SpeechProviderRegistration
  settings: SpeechProviderSetting[]
}

interface Snapshot {
  providers: RegisteredSpeechProvider[]
  errors: string[]
}

let snapshot: Snapshot = { providers: [], errors: [] }
let appliedFingerprint: string | null = null
let pending: Promise<void> | null = null

function errorText(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err)
}

/** 插件声明的设置项 → 带当前值的视图（密钥项只给 `hasValue`，明文不出网） */
function toProviderSettings(pluginId: string, items: UiSettingItem[]): SpeechProviderSetting[] {
  const { values, secretIds } = domain.pluginSettingStates(pluginId)
  const secrets = new Set(secretIds)
  return items.map((item) => {
    if (item.secret) return { ...item, hasValue: secrets.has(item.id) }
    const value = values[item.id]
    return value === undefined ? { ...item } : { ...item, value }
  })
}

function toCapabilities(reg: SpeechProviderRegistration): SpeechProviderCapabilities {
  const caps = reg.capabilities
  const maxDurationSec =
    typeof caps?.maxDurationSec === 'number' && Number.isFinite(caps.maxDurationSec) && caps.maxDurationSec > 0
      ? caps.maxDurationSec
      : SPEECH_MAX_DURATION_SECONDS
  return {
    streaming: caps?.streaming === true,
    languages: caps?.languages ?? 'auto',
    maxDurationSec,
    hints: caps?.hints === true
  }
}

/**
 * 重建语音识别服务快照。指纹没变时直接返回（幂等、可高频调用）。
 *
 * 失败只记日志并**保留上一次的快照**：一个插件写坏了不该让所有 provider 凭空消失。
 */
export async function refreshSpeechProviders(): Promise<void> {
  if (pending) return pending
  const task = (async () => {
    const descriptors = await discoverServerPlugins()
    const enabled = descriptors.filter((d) => activates(d, 'onSpeech'))
    const fingerprint = await pluginFingerprint(enabled)
    if (fingerprint === appliedFingerprint) return

    const providers: RegisteredSpeechProvider[] = []
    const errors: string[] = []
    for (const descriptor of enabled) {
      try {
        const runtime = await getPluginRuntime(descriptor)
        const regs = runtime.speech.list()
        if (!regs.length) continue
        const settings = toProviderSettings(descriptor.id, descriptor.manifest.settings ?? [])
        for (const reg of regs) {
          providers.push({
            id: pluginSpeechProviderId(descriptor.id, reg.id),
            localId: reg.id,
            pluginId: descriptor.id,
            pluginName: descriptor.name,
            registration: {
              ...reg,
              open: async (options, host) => {
                const currentRuntime = await getPluginRuntime(descriptor)
                const current = currentRuntime.speech.get(reg.id)
                if (!current) throw new Error('语音插件未注册这个 provider')
                return current.open(options, host)
              },
              ...(reg.test ? { test: async (host) => {
                const currentRuntime = await getPluginRuntime(descriptor)
                return currentRuntime.speech.get(reg.id)?.test?.(host)
              } } : {})
            },
            settings
          })
        }
      } catch (err) {
        errors.push(`${descriptor.name}：${err instanceof Error ? err.message : String(err)}`)
        console.warn(`[speech] 插件挂载失败（已跳过）：${descriptor.id}`, err)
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

/**
 * 作废快照：安装 / 卸载 / 启停 / 保存插件设置后调用。
 *
 * 不立即重建 —— 下一次读会按需重建；同时取消进行中的会话（旧凭据 / 旧适配器
 * 不该继续跑完一次转写）。
 */
export function invalidateSpeechProviders(pluginId?: string): void {
  appliedFingerprint = null
  void cancelAllActiveSpeechSessions('语音识别服务配置已变更', pluginId)
}

/** 快照里的 provider（刷新后取） */
export async function getSpeechProvider(id: string): Promise<RegisteredSpeechProvider | null> {
  await refreshSpeechProviders()
  return snapshot.providers.find((item) => item.id === id) ?? null
}

/** 快照里的全部 provider（刷新后取；调度器内部用） */
export async function getRegisteredSpeechProviders(): Promise<RegisteredSpeechProvider[]> {
  await refreshSpeechProviders()
  return snapshot.providers
}

function toInfo(provider: RegisteredSpeechProvider): SpeechProviderInfo {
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

/** `GET /api/speech/providers`：设置页与输入框判断「能用哪个识别服务」的全部依据 */
export async function listSpeechProviders(): Promise<SpeechProvidersResult> {
  await refreshSpeechProviders()
  const activeId = domain.getPrefs()['fizz.agent.speechProvider'] || SPEECH_AUTO_PROVIDER_ID
  return {
    providers: snapshot.providers.map(toInfo),
    activeId,
    errors: [...snapshot.errors]
  }
}
