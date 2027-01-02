/** 防回归：容器子智能体设置必须保留启用项，并把可选模型引用解析为可运行配置。 */
import { describe, expect, it, vi } from 'vitest'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import type { SubagentSettings } from '@fizz/workspace/subagent-settings'
import { resolveContainerSubagents } from './subagents'

const model = (id: string): AiModelConfig => ({
  id: `config-${id}`,
  name: id,
  kind: 'openai-compatible',
  model: id,
  models: [{ id }],
  apiKey: `key-${id}`,
  baseURL: 'https://model.invalid/v1',
  createdAt: 1,
  updatedAt: 1
})

describe('resolveContainerSubagents', () => {
  it('解析全局与单项模型，并保留定义、覆盖和步数设置', () => {
    const settings: SubagentSettings = {
      enabled: ['explorer', 'custom-review'],
      definitions: [{
        id: 'custom-review',
        name: '自定义审查',
        description: '核对实现',
        tools: ['read'],
        modelConfigId: 'definition-config',
        modelId: 'definition-model'
      }],
      overrides: { explorer: { id: 'explorer', name: '侦察员', description: '找代码', tools: ['read'] } },
      modelConfigId: 'fallback-config',
      modelId: 'fallback-model',
      models: { explorer: { modelConfigId: 'explorer-config', modelId: 'explorer-model' } },
      maxSteps: { explorer: 12 }
    }
    const resolveModelConfig = vi.fn((configId: string, modelId: string) => model(`${configId}:${modelId}`))

    const result = resolveContainerSubagents(settings, resolveModelConfig, 7)

    expect(result).toMatchObject({
      ids: ['explorer', 'custom-review'],
      defs: settings.definitions,
      overrides: settings.overrides,
      model: model('fallback-config:fallback-model'),
      perIdModels: {
        explorer: model('explorer-config:explorer-model'),
        'custom-review': model('definition-config:definition-model')
      },
      maxSteps: { explorer: 12 },
      maxRetries: 7
    })
    expect(resolveModelConfig).toHaveBeenCalledTimes(3)
  })

  it('没有启用子智能体时不向容器传配置', () => {
    expect(resolveContainerSubagents({ enabled: [] }, vi.fn())).toBeUndefined()
  })

  it('单项模型失效时继续使用可用的兜底配置', () => {
    const settings: SubagentSettings = {
      enabled: ['explorer'],
      modelConfigId: 'fallback-config',
      modelId: 'fallback-model',
      models: { explorer: { modelConfigId: 'deleted-config', modelId: 'gone' } }
    }
    const resolveModelConfig = (configId: string, modelId: string): AiModelConfig => {
      if (configId === 'deleted-config') throw new Error('不存在')
      return model(`${configId}:${modelId}`)
    }
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const result = resolveContainerSubagents(settings, resolveModelConfig)

    expect(result?.model).toEqual(model('fallback-config:fallback-model'))
    expect(result?.perIdModels).toBeUndefined()
    expect(warning).toHaveBeenCalledOnce()
    warning.mockRestore()
  })
})
