/** 防回归：真实插件接入宿主后只有临近上限才报预算，停用插件不影响最后一步的纯文本硬闸。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentStreamEvent, AiModelConfig } from '@fizz/contracts/types'
import { runAgent } from '@fizz/agent'
import plugin from './index'

const { streamText } = vi.hoisted(() => ({ streamText: vi.fn() }))
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()), streamText
}))
vi.mock('../../../../../packages/agent/src/resolve-model', () => ({ resolveModel: () => ({ modelId: 'mock' }) }))
vi.mock('../../../../../packages/agent/src/retry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../packages/agent/src/retry')>()),
  sleepWithSignal: async () => true
}))

describe('时间感知插件接入', () => {
  it('提示合并且幂等，无插件也保留强制收尾', async () => {
    for (const enabled of [true, false]) {
      streamText.mockReset()
      const sent: Array<{ messages: unknown[]; toolChoice?: string }> = []
      streamText.mockImplementation((opts) => ({
        fullStream: (async function* () {
          let messages = opts.messages
          for (const stepNumber of [0, 1, 3, 5]) {
            const next = await opts.prepareStep({ messages, stepNumber })
            messages = next.messages
            sent.push(next)
            opts.onStepEnd({ response: { messages: [] }, usage: {} })
          }
          yield { type: 'text-delta', text: 'done' }
          yield { type: 'finish', finishReason: 'stop' }
        })()
      }))
      await runAgent({
        scope: { kind: 'global', id: 'w1', name: 'W' }, history: [], skills: [], maxSteps: 6,
        model: { provider: 'openai', apiKey: 'sk-test', models: [], model: 'm1' } as unknown as AiModelConfig,
        assemble: () => ({ instructions: 'SYS', plugins: [
          { plugin: (ctx) => { ctx.tools.register('work', { execute: async () => 'ok' }) } },
          ...(enabled ? [{ plugin }] : [])
        ] })
      })
      expect(JSON.stringify(sent[0])).not.toContain('Step budget:')
      expect(JSON.stringify(sent[1])).not.toContain('Step budget:')
      expect(JSON.stringify(sent[2]).includes('3 / 6 steps used, 3 left')).toBe(enabled)
      const final = JSON.stringify(sent[3])
      expect(final.includes('last step')).toBe(enabled)
      expect(final.includes('Previous completed step:')).toBe(enabled)
      expect(final.match(/System notice: step context/g) ?? []).toHaveLength(enabled ? 1 : 0)
      expect(sent[3]?.toolChoice).toBe('none')
    }
  })

  it('断点续跑沿用整轮预算与上一步时间，不按剩余预算重新计算提醒阈值', async () => {
    streamText.mockReset()
    const snapshots: string[] = []
    let attempts = 0
    streamText.mockImplementation((opts) => {
      const attempt = attempts++
      return {
        fullStream: (async function* () {
          if (attempt === 0) {
            await opts.prepareStep({ messages: opts.messages, stepNumber: 0 })
            yield { type: 'tool-call', toolCallId: 't1', toolName: 'work', input: {} }
            yield { type: 'tool-result', toolCallId: 't1', toolName: 'work', output: 'ok' }
            opts.onStepEnd({ response: { messages: [] }, usage: {} })
            // 整轮 30 步，已用 24 步，还剩 6 > 提醒阈值 5。
            const next = await opts.prepareStep({ messages: opts.messages, stepNumber: 24 })
            snapshots.push(JSON.stringify(next.messages))
            yield { type: 'error', error: new Error('connection reset') }
          } else {
            const resumed = await opts.prepareStep({ messages: opts.messages, stepNumber: 0 })
            snapshots.push(JSON.stringify(resumed.messages))
            const next = await opts.prepareStep({ messages: resumed.messages, stepNumber: 1 })
            snapshots.push(JSON.stringify(next.messages))
            yield { type: 'text-delta', text: 'done' }
            yield { type: 'finish', finishReason: 'stop' }
          }
        })()
      }
    })
    const events: AgentStreamEvent[] = []
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' }, history: [], skills: [], maxSteps: 30, maxRetries: 1,
      model: { provider: 'openai', apiKey: 'sk-test', models: [], model: 'm1' } as unknown as AiModelConfig,
      assemble: () => ({ instructions: 'SYS', plugins: [{ plugin }] }),
      onEvent: (event) => events.push(event)
    })
    expect(attempts).toBe(2)
    expect(events.find((event) => event.type === 'retry')).toMatchObject({ resume: true })
    expect(snapshots[0]).not.toContain('Step budget:')
    expect(snapshots[1]).not.toContain('Step budget:')
    expect(snapshots[1]).toContain('Previous completed step:')
    expect(snapshots[2]).toContain('25 / 30 steps used, 5 left')
    expect(snapshots[2]?.match(/System notice: step context/g)).toHaveLength(1)
  })
})
