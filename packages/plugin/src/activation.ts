import type { PluginActivation, PluginManifest, PluginRequirement, PluginRuntimeMode } from './types'

export const processServices = ['tools', 'prompt', 'models', 'rpc', 'speech', 'tts', 'storage', 'stream', 'workspace', 'locale', 'i18n', 'hooks', 'ws', 'sessions', 'trace', 'dataTransfer'] as const satisfies readonly PluginRequirement[]
const hostOnly = ['tasks', 'turns', 'syncHooks', 'toolDecorators'] as const satisfies readonly PluginRequirement[]
const events: PluginActivation[] = ['onAgentTurn', 'onConversation', 'onModelDiscovery', 'onSpeech', 'onTts', 'onStartup', 'onRpc', 'onWs']

function choices<T extends string>(value: unknown, allowed: readonly T[], name: string): T[] {
  if (!Array.isArray(value) || !value.every(item => allowed.includes(item))) {
    throw new Error(`${name} 必须是数组，可用值：${allowed.join(', ')}`)
  }
  return [...new Set<T>(value)]
}

export function activationPolicy(record: Record<string, unknown>, runtime: PluginRuntimeMode): Pick<PluginManifest, 'activationEvents' | 'requires' | 'idleTimeoutMs' | 'eager'> {
  const policy: ReturnType<typeof activationPolicy> = {}
  if (record.activationEvents !== undefined) policy.activationEvents = choices(record.activationEvents, events, 'activationEvents')
  if (record.eager === true || policy.activationEvents?.includes('onStartup')) policy.eager = true
  if (record.requires !== undefined) {
    const req = record.requires
    if (!req || typeof req !== 'object' || !('services' in req) || Object.keys(req).length !== 1) throw new Error('requires 只支持 services')
    policy.requires = { services: choices(req.services, runtime === 'host' ? [...processServices, ...hostOnly] : processServices, `${runtime} requires.services`) }
  }
  const ms = record.idleTimeoutMs
  if (ms !== undefined) {
    if (runtime !== 'process' || policy.eager || policy.activationEvents?.join() !== 'onRpc' || typeof ms !== 'number' || !Number.isInteger(ms) || ms < 1000 || ms > 2_147_483_647) {
      throw new Error('idleTimeoutMs 仅适用于非 eager、仅 onRpc 的 process 插件，范围 1000–2147483647')
    }
    policy.idleTimeoutMs = ms
  }
  return policy
}
