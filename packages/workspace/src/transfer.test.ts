/** 防回归：模型配置可随数据包导入导出，但不携带 API key；覆盖时保留本机密钥。 */
import { describe, expect, it } from 'vitest'
import {
  ALL_TRANSFER_KINDS,
  FILE_OF,
  applyTransferPayload,
  buildTransferPayload,
  parseTransferDocument,
  type TransferSnapshot
} from './transfer'
import type { CoreData } from './store'

const snapshot = (): TransferSnapshot => ({
  hosts: [],
  hostGroups: [],
  scripts: [],
  scriptGroups: [],
  models: [{
    id: 'gateway-1',
    name: 'Gateway',
    kind: 'openai',
    models: [{
      id: 'gpt-test',
      name: '主力模型',
      contextWindow: 128000,
      settings: { toolCall: false, maxOutputTokens: 4096 }
    }],
    baseURL: 'https://example.invalid/v1',
    apiStyle: 'responses',
    temperature: 0.4,
    maxTokens: 8192,
    contextMessages: 20,
    createdAt: 100,
    updatedAt: 200,
    // 运行时 View 可能带脱敏字段，导出结果不能把它们带出去
    ...({ apiKey: 'plain-secret', hasApiKey: true, readOnly: false } as object)
  }]
})

describe('models transfer', () => {
  it('registers models kind and file name', () => {
    expect(ALL_TRANSFER_KINDS).toContain('models')
    expect(FILE_OF.models).toBe('models.json')
  })

  it('exports gateway and model entries without API key or derived flags', () => {
    const { payload, itemCount } = buildTransferPayload('models', snapshot())
    expect(itemCount).toBe(1)
    const item = payload.items[0] as Record<string, unknown>
    expect(item).toMatchObject({
      id: 'gateway-1',
      name: 'Gateway',
      kind: 'openai',
      baseURL: 'https://example.invalid/v1',
      apiStyle: 'responses',
      models: [expect.objectContaining({ id: 'gpt-test', contextWindow: 128000 })]
    })
    const text = JSON.stringify(payload)
    expect(text).not.toContain('plain-secret')
    expect(text).not.toContain('apiKey')
    expect(text).not.toContain('hasApiKey')
  })

  it('imports as upsert and preserves existing encrypted apiKey and createdAt', () => {
    const { payload } = buildTransferPayload('models', snapshot())
    payload.items.push({ id: 'gateway-2', name: 'New', kind: 'deepseek', models: [{ id: 'deepseek-chat' }] })
    payload.items.push({ id: 'broken', name: 'Bad kind', kind: 'nope', models: [] })
    const data = {
      models: [{
        id: 'gateway-1',
        name: 'Old',
        kind: 'openai',
        models: [],
        model: '',
        apiKey: 'enc:existing',
        createdAt: 55,
        updatedAt: 55
      }]
    } as unknown as CoreData
    const applied = applyTransferPayload('models', payload, data)
    expect(applied.added).toBe(1)
    expect(applied.updated).toBe(1)
    expect(applied.skipped).toBe(1)
    const models = applied.patch.models ?? []
    const updated = models.find((m) => m.id === 'gateway-1')!
    expect(updated.apiKey).toBe('enc:existing')
    expect(updated.createdAt).toBe(55)
    expect(updated.name).toBe('Gateway')
    expect(updated.models[0]?.settings?.toolCall).toBe(false)
    const added = models.find((m) => m.id === 'gateway-2')!
    expect(added.model).toBe('deepseek-chat')
    expect(added.apiKey).toBeUndefined()
    expect(models.some((m) => m.id === 'broken')).toBe(false)
  })

  it('accepts standalone models.json documents', () => {
    const { payload } = buildTransferPayload('models', snapshot())
    expect(parseTransferDocument('my-models.json', JSON.stringify(payload)).kind).toBe('models')
  })
})
