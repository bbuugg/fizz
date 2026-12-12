/** 防回归：时间与临近上限的步数提醒共用一个插件段落，普通步骤不提前报剩余预算。 */
import { describe, expect, it } from 'vitest'
import plugin, { renderStepContext } from './index'

const info = {
  usedSteps: 4,
  maxSteps: 80,
  elapsedMs: 52800,
  previousStep: {
    durationMs: 18600,
    tools: [
      { toolCallId: 'a', toolName: 'read', durationMs: 200, failed: false },
      { toolCallId: 'b', toolName: 'shell', durationMs: 6300, failed: true }
    ]
  }
}

describe('时间感知的步骤上下文', () => {
  it('每步报告上一步和各个工具的耗时，不提前附加步数提醒', () => {
    const text = renderStepContext(info)
    expect(text).toContain('18.6 s')
    expect(text).toContain('52.8 s')
    expect(text).toContain('read [a]: 0.2 s')
    expect(text).toContain('shell [b]: 6.3 s (failed)')
    expect(text).not.toContain('steps used')
    expect(text).not.toContain('left')
  })

  it('保持原提醒阈值：80 步剩 8 步才附加，小预算至少留 3 步', () => {
    expect(renderStepContext({ ...info, usedSteps: 71 })).not.toContain('steps used')
    expect(renderStepContext({ ...info, usedSteps: 72 })).toContain('72 / 80 steps used, 8 left')
    expect(renderStepContext({ ...info, maxSteps: 12, usedSteps: 8 })).not.toContain('steps used')
    expect(renderStepContext({ ...info, maxSteps: 12, usedSteps: 9 })).toContain('3 left')
    expect(renderStepContext({ ...info, maxSteps: 30, usedSteps: 25 })).toContain('5 left')
  })

  it('最后一步要求纯文本收尾；首步没有虚构的上一步计时', () => {
    expect(renderStepContext({ ...info, usedSteps: 79 })).toContain('Do not call any more tools')
    expect(renderStepContext({ ...info, usedSteps: 79 })).toContain('last step')
    expect(renderStepContext({ usedSteps: 0, maxSteps: 80, elapsedMs: 0 })).toBe('')
    expect(renderStepContext({ usedSteps: 0, maxSteps: 1, elapsedMs: 0 })).toContain('last step')
  })

  it('around 钩子保留其它插件内容', () => {
    let listener: ((state: typeof info, next: () => string) => string) | undefined
    const ctx = {
      inject: (_deps: string[], cb: (c: unknown) => void) => cb(ctx),
      hooks: { on: (name: string, fn: typeof listener) => { expect(name).toBe('step:context'); listener = fn } }
    }
    plugin.apply(ctx as never)
    expect(listener?.(info, () => 'other plugin')).toContain('other plugin\n\n')
  })
})
