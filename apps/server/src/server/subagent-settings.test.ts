/** 防止设置页与助手看到两套内置规格，尤其是零工具覆盖与默认指令的回退语义。 */
import { describe, expect, it } from 'vitest'
import { SUBAGENT_SPECS } from '@fizz/agent'
import { BUILTIN_SUBAGENT_IDS } from '@fizz/workspace/subagent-settings'
import { builtinSubagentViews } from './subagent-settings'

describe('builtinSubagentViews', () => {
  it('未覆盖时返回引擎内置规格，读图保持零工具', () => {
    const views = builtinSubagentViews({ enabled: [] })
    expect(views.map((item) => item.id)).toEqual(BUILTIN_SUBAGENT_IDS)
    for (const view of views) {
      const spec = SUBAGENT_SPECS[view.id]
      expect(view).toMatchObject({ name: spec.name, description: spec.description, instructions: spec.instructions, overridden: false })
      expect(view.tools).toEqual(expect.arrayContaining([...spec.includeTools]))
      expect(view.tools).toHaveLength(spec.includeTools.length)
    }
    expect(views.find((item) => item.id === 'image_reader')?.tools).toEqual([])
  })

  it('生效覆盖严格保留零工具；缺指令时恢复内置默认', () => {
    const views = builtinSubagentViews({
      enabled: [],
      overrides: {
        explorer: { id: 'explorer', name: '新名', description: '新用途', tools: [] },
        reviewer: { id: 'reviewer', name: '审查', description: '审查代码', tools: ['run_command', 'read', 'invalid', 'read'], instructions: '新指令' }
      }
    })
    expect(views[0]).toMatchObject({ name: '新名', tools: [], instructions: SUBAGENT_SPECS.explorer.instructions, overridden: true })
    expect(views[1]).toMatchObject({ tools: ['read', 'run_command'], instructions: '新指令', overridden: true })
  })
})
