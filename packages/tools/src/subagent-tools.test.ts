/**
 * 防的回归：配置工具绕过权限、局部修改覆盖其他子智能体、审批期间设置丢失，
 * 以及内置项被删除、清空专用偏好后又从旧定义中复活。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  BUILTIN_SUBAGENT_IDS,
  normalizeSubagentSettings,
  SUBAGENT_MAX_DEFINITIONS,
  SUBAGENT_MAX_STEPS,
  type SubagentSettings
} from '@fizz/contracts/types'
import { buildSubagentTools, SUBAGENT_TOOLS, type SubagentToolsDeps } from './subagent-tools'

const custom = {
  id: 'custom-12345678', name: '文档', description: '查文档', instructions: '引用来源', tools: ['read'],
  maxSteps: 12, modelConfigId: 'config-1', modelId: 'model-1'
}

function deps(initial: Partial<SubagentSettings> = {}): SubagentToolsDeps {
  let settings = normalizeSubagentSettings({
    enabled: ['explorer', custom.id], definitions: [custom],
    models: { reviewer: { modelConfigId: 'config-1', modelId: 'model-1' } },
    maxSteps: { reviewer: 23 }, ...initial
  })
  return {
    permissionMode: 'confirm',
    requestConfirm: vi.fn(async () => true),
    subagents: {
      get: () => settings,
      save: vi.fn((patch) => {
        settings = normalizeSubagentSettings({ ...settings, ...patch })
        return settings
      }),
      builtins: (current) => BUILTIN_SUBAGENT_IDS.map((id) => ({
        id, name: id, description: `用途 ${id}`, instructions: `默认指令 ${id}`, tools: ['read'],
        ...current.overrides?.[id], overridden: !!current.overrides?.[id]
      })),
      listModels: () => [{ id: 'config-1', models: [{ id: 'model-1' }] }]
    }
  }
}

async function run(instance: SubagentToolsDeps, name: string, input: unknown = {}): Promise<string> {
  const entry = buildSubagentTools(instance)[name] as unknown as {
    execute: (input: unknown, options: { toolCallId: string }) => Promise<unknown>
  }
  return String(await entry.execute(input, { toolCallId: 'call-1' }))
}

describe('子智能体配置工具', () => {
  it('工具名与导出清单一致', () => {
    expect(Object.keys(buildSubagentTools(deps())).sort()).toEqual([...SUBAGENT_TOOLS].sort())
  })

  it('只读模式可列出内置与自定义完整配置及继承来源，不弹审批', async () => {
    const instance = deps()
    instance.permissionMode = 'readonly'
    const list = JSON.parse(await run(instance, 'list_subagents'))
    expect(list.subagents).toHaveLength(4)
    expect(list.subagents.find((item: { id: string }) => item.id === custom.id)).toMatchObject({
      id: custom.id, name: custom.name, description: custom.description,
      instructions: custom.instructions, tools: custom.tools, maxSteps: custom.maxSteps,
      builtin: false, enabled: true, modelSource: 'subagent',
      model: { modelConfigId: 'config-1', modelId: 'model-1' }
    })
    expect(list.availableTools).toContain('run_command')
    expect(instance.requestConfirm).not.toHaveBeenCalled()
    expect(instance.subagents.save).not.toHaveBeenCalled()
  })

  it('详情使用生效覆盖、步数与全局模型兜底', async () => {
    const instance = deps({
      overrides: { explorer: { id: 'explorer', name: '自定侦察', description: '新用途', tools: [] } },
      modelConfigId: 'global-config', modelId: 'global-model', maxSteps: { explorer: 7 }
    })
    expect(JSON.parse(await run(instance, 'get_subagent', { id: 'explorer' }))).toMatchObject({
      name: '自定侦察', tools: [], overridden: true, maxSteps: 7, modelSource: 'global',
      model: { modelConfigId: 'global-config', modelId: 'global-model' }
    })
    expect(await run(instance, 'get_subagent', { id: 'missing' })).toContain('list_subagents')
  })

  it('新建自动分配合法 id，默认关闭，保留其他配置', async () => {
    const instance = deps()
    const before = instance.subagents.get()
    const result = JSON.parse(await run(instance, 'create_subagent', {
      name: ' 新助手 ', description: ' 新用途 ', instructions: '遵守约束', tools: ['grep', 'read', 'grep']
    }))
    expect(result.ok).toBe(true)
    expect(result.subagent).toMatchObject({ name: '新助手', description: '新用途', enabled: false, tools: ['read', 'grep'] })
    expect(result.subagent.id).toMatch(/^custom-[0-9a-f]{8}$/)
    expect(instance.subagents.get()).toMatchObject({ ...before, definitions: expect.arrayContaining([custom]) })
    expect(instance.subagents.get().definitions).toHaveLength(2)
    expect(result.note).toContain('later turns')
    expect(instance.requestConfirm).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'create_subagent', toolCallId: 'call-1' }))
  })

  it('新建可显式启用并配置模型、步数和零工具', async () => {
    const instance = deps()
    const result = JSON.parse(await run(instance, 'create_subagent', {
      name: '只回答', description: '零工具', tools: [], enabled: true, maxSteps: 4,
      model: { modelConfigId: 'config-1', modelId: 'model-1' }
    }))
    expect(result.subagent).toMatchObject({ enabled: true, tools: [], maxSteps: 4, modelSource: 'subagent' })
    expect(instance.subagents.get().enabled).toContain('explorer')
  })

  it('只改名字保留指令、工具、旧模型与步数', async () => {
    const instance = deps()
    await run(instance, 'update_subagent', { id: custom.id, name: '新名' })
    expect(instance.subagents.get().definitions).toEqual([{ ...custom, name: '新名' }])
    expect(instance.subagents.save).toHaveBeenCalledWith({ definitions: [{ ...custom, name: '新名' }] })
  })

  it('清空偏好也清除旧定义的值，不从旧兜底复活', async () => {
    const instance = deps({
      models: { [custom.id]: { modelConfigId: 'config-1', modelId: 'model-1' } },
      maxSteps: { [custom.id]: 33 }
    })
    const result = JSON.parse(await run(instance, 'update_subagent', {
      id: custom.id, tools: [], instructions: '', model: null, maxSteps: null, enabled: false
    }))
    expect(result.subagent).toMatchObject({ tools: [], instructions: '', model: null, modelSource: 'parent', maxSteps: 80, enabled: false })
    const def = instance.subagents.get().definitions?.[0]
    expect(def).not.toHaveProperty('modelConfigId')
    expect(def).not.toHaveProperty('maxSteps')
    expect(instance.subagents.get().enabled).toEqual(['explorer'])
  })

  it('可覆盖内置项，但启停 / 模型 / 步数不创建无关的内容覆盖', async () => {
    const instance = deps()
    await run(instance, 'update_subagent', { id: 'explorer', enabled: false, maxSteps: 9 })
    expect(instance.subagents.get().overrides).toBeUndefined()
    await run(instance, 'update_subagent', { id: 'explorer', name: '侦察员', tools: [] })
    expect(instance.subagents.get().overrides?.explorer).toMatchObject({ name: '侦察员', tools: [], instructions: '默认指令 explorer' })
    expect(instance.subagents.get().maxSteps).toMatchObject({ explorer: 9, reviewer: 23 })
    expect(await run(instance, 'delete_subagent', { id: 'explorer' })).toContain('cannot be deleted')
    expect(instance.subagents.get().overrides?.explorer).toBeDefined()
  })

  it('删除仅移除目标定义及关联状态，其他配置不变', async () => {
    const instance = deps({
      models: { [custom.id]: { modelConfigId: 'config-1', modelId: 'model-1' }, reviewer: { modelConfigId: 'config-1', modelId: 'model-1' } },
      maxSteps: { [custom.id]: 11, reviewer: 23 }
    })
    const result = JSON.parse(await run(instance, 'delete_subagent', { id: custom.id }))
    expect(result.deleted.id).toBe(custom.id)
    expect(result.remaining).toEqual([])
    expect(instance.subagents.get()).toMatchObject({
      enabled: ['explorer'], models: { reviewer: { modelConfigId: 'config-1', modelId: 'model-1' } }, maxSteps: { reviewer: 23 }
    })
    expect(instance.subagents.get().models).not.toHaveProperty(custom.id)
    expect(instance.subagents.get().maxSteps).not.toHaveProperty(custom.id)
  })

  it.each(['update_subagent', 'delete_subagent'])('%s 对未知 id 不审批、不写盘', async (name) => {
    const instance = deps()
    expect(await run(instance, name, { id: 'missing', name: '新名' })).toContain('No subagent has id')
    expect(instance.requestConfirm).not.toHaveBeenCalled()
    expect(instance.subagents.save).not.toHaveBeenCalled()
  })

  it.each([
    { name: ' ', description: '用途', tools: [] },
    { name: '名字', description: '', tools: [] },
    { name: '名字', description: '用途', tools: ['browser'] },
    { name: '名字', description: '用途', tools: [], maxSteps: SUBAGENT_MAX_STEPS + 1 },
    { name: '名字', description: '用途', tools: [], maxSteps: 1.5 },
    { name: '名字', description: '用途', tools: [], model: { modelId: 'model-1' } }
  ])('无效参数直接拒绝，不让归一化悄悄丢字段', async (input) => {
    const instance = deps()
    expect(await run(instance, 'create_subagent', input)).toContain('Invalid subagent parameters')
    expect(instance.subagents.save).not.toHaveBeenCalled()
    expect(instance.requestConfirm).not.toHaveBeenCalled()
  })

  it('不存在的模型、空更新都不写盘', async () => {
    const instance = deps()
    expect(await run(instance, 'update_subagent', { id: custom.id, model: { modelConfigId: 'nope', modelId: 'model-1' } })).toContain('dedicated model does not exist')
    expect(await run(instance, 'update_subagent', { id: custom.id })).toContain('at least one field')
    expect(instance.subagents.save).not.toHaveBeenCalled()
  })

  it('达到数量上限时不静默丢弃新建项', async () => {
    const instance = deps({ definitions: Array.from({ length: SUBAGENT_MAX_DEFINITIONS }, (_, i) => ({ ...custom, id: `custom-${i}` })) })
    expect(await run(instance, 'create_subagent', { name: '新', description: '用途', tools: [] })).toContain(`at most ${SUBAGENT_MAX_DEFINITIONS} custom subagents`)
    expect(instance.subagents.save).not.toHaveBeenCalled()
  })

  it.each(['create_subagent', 'update_subagent', 'delete_subagent'])('%s 复用三档权限与无通道拒绝策略', async (name) => {
    const input = name === 'create_subagent' ? { name: '新', description: '用途', tools: [] } : { id: custom.id, name: '新' }
    for (const mode of ['readonly', 'confirm', 'full'] as const) {
      const instance = deps()
      instance.permissionMode = mode
      delete instance.requestConfirm
      const out = await run(instance, name, input)
      if (mode === 'full') expect(instance.subagents.save).toHaveBeenCalledOnce()
      else {
        expect(instance.subagents.save).not.toHaveBeenCalled()
        expect(out).toContain(mode === 'readonly' ? 'read-only' : 'requires user confirmation')
      }
    }
    const refused = deps()
    refused.requestConfirm = vi.fn(async () => false)
    expect(await run(refused, name, input)).toContain('denied')
    expect(refused.subagents.save).not.toHaveBeenCalled()
  })

  it('运行中改权限档立即生效', async () => {
    const instance = deps()
    let mode: 'confirm' | 'readonly' | 'full' = 'confirm'
    instance.getPermissionMode = () => mode
    await run(instance, 'update_subagent', { id: custom.id, name: 'A' })
    mode = 'readonly'
    await run(instance, 'update_subagent', { id: custom.id, name: 'B' })
    mode = 'full'
    await run(instance, 'update_subagent', { id: custom.id, name: 'C' })
    expect(instance.requestConfirm).toHaveBeenCalledOnce()
    expect(instance.subagents.save).toHaveBeenCalledTimes(2)
    expect(instance.subagents.get().definitions?.[0].name).toBe('C')
  })

  it.each(['create_subagent', 'update_subagent', 'delete_subagent'])('%s 审批后合并最新设置，不覆盖审批期间的更改', async (name) => {
    const instance = deps()
    instance.requestConfirm = vi.fn(async () => {
      instance.subagents.save({
        definitions: [{ ...custom, instructions: '审批期间的新指令' }, { ...custom, id: 'custom-second' }],
        enabled: ['reviewer', custom.id], maxSteps: { reviewer: 99 }
      })
      return true
    })
    await run(instance, name, name === 'create_subagent'
      ? { name: '新', description: '用途', tools: [] }
      : { id: custom.id, name: '新名' })
    const settings = instance.subagents.get()
    expect(settings.definitions?.some((def) => def.id === 'custom-second')).toBe(true)
    expect(settings.enabled).toContain('reviewer')
    expect(settings.maxSteps?.reviewer).toBe(99)
    if (name !== 'delete_subagent') expect(settings.definitions?.find((def) => def.id === custom.id)?.instructions).toBe('审批期间的新指令')
  })
})
