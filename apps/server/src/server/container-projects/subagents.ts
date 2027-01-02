import type { AgentSubagentOptions } from '@fizz/agent'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import type { SubagentSettings } from '@fizz/workspace/subagent-settings'
import { appLog } from '@fizz/workspace'

/** 容器请求中可 JSON 序列化的子智能体配置；图片字节从已内联的历史消息读取。 */
export type ContainerSubagentOptions = Omit<AgentSubagentOptions, 'images'>

/** 容器内无法刷新 OAuth 令牌，OAuth 模型配置在容器链路里按「不可用」处理（沿用父模型）。 */
function resolveContainerModel(
  resolveModelConfig: (configId: string, modelId: string) => AiModelConfig,
  configId: string,
  modelId: string
): AiModelConfig {
  const config = resolveModelConfig(configId, modelId)
  if (config.authMode === 'oauth') throw new Error('容器型项目不支持 OAuth 模型配置')
  return config
}

/**
 * 将设置页保存的模型引用解析成容器可直接使用的完整模型配置。
 * 与普通内置 Agent 同优先级：单项模型 > 全局兜底模型 > 父模型。
 */
export function resolveContainerSubagents(
  settings: SubagentSettings,
  resolveModelConfig: (configId: string, modelId: string) => AiModelConfig,
  maxRetries?: number
): ContainerSubagentOptions | undefined {
  if (settings.enabled.length === 0) return undefined

  let model: AiModelConfig | undefined
  if (settings.modelConfigId && settings.modelId) {
    try {
      model = resolveContainerModel(resolveModelConfig, settings.modelConfigId, settings.modelId)
    } catch (err) {
      console.warn('[subagent] 子智能体模型不可用，沿用父会话模型：', err)
      appLog.warn(
        'container',
        '子智能体模型不可用，沿用父会话模型',
        err instanceof Error ? (err.stack ?? err.message) : String(err)
      )
    }
  }

  const defs = settings.definitions ?? []
  const perIdModels: Record<string, AiModelConfig> = {}
  for (const def of defs) {
    if (!def.modelConfigId || !def.modelId) continue
    try {
      perIdModels[def.id] = resolveContainerModel(resolveModelConfig, def.modelConfigId, def.modelId)
    } catch (err) {
      console.warn(`[subagent] 子智能体「${def.name}」的模型不可用，沿用兜底模型：`, err)
      appLog.warn(
        'container',
        `子智能体「${def.name}」的模型不可用，沿用兜底模型`,
        err instanceof Error ? (err.stack ?? err.message) : String(err)
      )
    }
  }
  for (const [id, ref] of Object.entries(settings.models ?? {})) {
    if (!ref?.modelConfigId || !ref.modelId) continue
    try {
      // 与普通 Agent 一致：内置 models[id] 优先于定义或全局兜底模型。
      perIdModels[id] = resolveContainerModel(resolveModelConfig, ref.modelConfigId, ref.modelId)
    } catch (err) {
      console.warn(`[subagent] 子智能体「${id}」的模型不可用，沿用兜底模型：`, err)
      appLog.warn(
        'container',
        `子智能体「${id}」的模型不可用，沿用兜底模型`,
        err instanceof Error ? (err.stack ?? err.message) : String(err)
      )
    }
  }

  return {
    ids: [...settings.enabled],
    ...(defs.length > 0 ? { defs } : {}),
    ...(settings.overrides ? { overrides: settings.overrides } : {}),
    ...(Object.keys(perIdModels).length > 0 ? { perIdModels } : {}),
    ...(model ? { model } : {}),
    ...(settings.maxSteps ? { maxSteps: settings.maxSteps } : {}),
    ...(maxRetries !== undefined ? { maxRetries } : {})
  }
}
