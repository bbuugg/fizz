/** 防回归：独立子智能体仅使用常量预算；主 Agent 动态文案的测试在时间感知插件内。 */
import { describe, expect, it } from 'vitest'
import { stepBudgetHint, stepBudgetRemaining } from './prompt'

describe('宿主预算约束', () => {
  it('子智能体的静态说明只包含总预算', () => {
    const hint = stepBudgetHint(80)
    expect(hint).toContain('80')
    expect(hint).toContain('tool steps')
    expect(hint).not.toContain('8 left')
  })

  it('剩余步数包含即将发出的收尾步', () => {
    expect(stepBudgetRemaining({ maxSteps: 80, used: 72 })).toBe(8)
    expect(stepBudgetRemaining({ maxSteps: 80, used: 79 })).toBe(1)
  })
})
