/**
 * 这组测试在防什么回归：过程组件的输入来自普通工具文本，解析失败时必须回退原始输出，
 * 不能把普通日志误判成来源、堆栈或测试结果。
 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentMessagePart } from '@fizz/contracts/types'
import { exitCodeOf, processFailed, stackTraceOf, taskProgress, testResultsOf, webSourcesOf } from './process-adapters'

function tool(overrides: Partial<Extract<AgentMessagePart, { type: 'tool-call' }>> = {}): Extract<AgentMessagePart, { type: 'tool-call' }> {
  return {
    type: 'tool-call',
    toolCallId: 'call-1',
    toolName: 'run_command',
    input: { command: 'pnpm test' },
    ...overrides
  }
}

describe('process adapters', () => {
  it('流式更新组计数时不反复解析已完成步骤的大段输出', () => {
    const part = tool()
    const output = 'log\n'.repeat(10000) + '[exit code: 0]'
    const readOutput = vi.fn(() => output)
    Object.defineProperty(part, 'output', { get: readOutput, enumerable: true })
    taskProgress([part], false)
    const reads = readOutput.mock.calls.length
    for (let i = 0; i < 20; i++) taskProgress([part], false)
    // toolState 自身只判断 output 是否存在；失败解析不应重复读取正文。
    expect(readOutput.mock.calls.length - reads).toBeLessThanOrEqual(20)
    expect(processFailed({ ...part, output: '[exit code: 2]' })).toBe(true)
  })
  it('tracks unfinished parallel steps even after the last call returns', () => {
    const steps = [tool(), tool({ toolCallId: 'second', output: 'ok' })]
    expect(taskProgress(steps, false)).toEqual({ total: 2, running: true, failed: false, failedCount: 0 })
    expect(taskProgress(steps, true)).toEqual({ total: 2, running: false, failed: true, failedCount: 1 })
  })

  it('counts each failed tool call once when both call and result parts are present', () => {
    const steps: AgentMessagePart[] = [
      tool({ output: 'failed', isError: true }),
      { type: 'tool-result', toolCallId: 'call-1', toolName: 'run_command', output: 'failed', isError: true },
      tool({ toolCallId: 'call-2', output: 'ok' }),
      { type: 'tool-result', toolCallId: 'call-2', toolName: 'run_command', output: 'ok' }
    ]
    expect(taskProgress(steps, true)).toEqual({ total: 2, running: false, failed: true, failedCount: 1 })
  })
  it('extracts and deduplicates web fetch sources', () => {
    const page = tool({
      toolName: 'web_fetch',
      input: { url: 'https://docs.example.test/start' },
      output: '# Example docs\nSource URL: https://docs.example.test/\n\n- [Guide](https://docs.example.test/guide)\n- [Guide](https://docs.example.test/guide)'
    })
    const sources = webSourcesOf([page, page, tool({ toolName: 'web_fetch', input: { url: 'https://pending.test' } })])
    expect(sources).toEqual([
      { url: 'https://docs.example.test/', title: 'Example docs' }
    ])
  })

  it('separates application and framework stack frames', () => {
    const trace = stackTraceOf('TypeError: bad\n    at seedUsers (src/seed.ts:27:34)\n    at Module._compile (node:internal/modules/cjs/loader:1554:14)')
    expect(trace?.error).toBe('TypeError: bad')
    expect(trace?.appFrames).toHaveLength(1)
    expect(trace?.internalFrames).toHaveLength(1)
    expect(trace?.appFrames[0]?.file).toBe('src/seed.ts')
  })

  it('parses structured test results and text test output', () => {
    const structured = testResultsOf({
      suites: [{ name: 'checkout.test.ts', tests: [{ name: 'charges card', status: 'failed', error: 'expected 2' }] }]
    })
    expect(structured?.suites[0]?.tests[0]).toEqual({ name: 'charges card', status: 'failed', error: 'expected 2' })

    const text = testResultsOf(' ✓ src/cart.test.ts > cart > adds item\n × src/cart.test.ts > cart > removes item\n[exit code: 1]')
    expect(text?.suites[0]?.tests.map((test) => test.status)).toEqual(['passed', 'failed'])
    expect(exitCodeOf('[exit code: 1]')).toBe(1)
  })

  it('keeps Vitest file summaries separate from individual tests', () => {
    const result = testResultsOf(' ✓ src/cart.test.ts (6 tests) 41ms\n Tests  6 passed (6)')
    expect(result?.summary).toBe('6 passed')
    expect(result?.suites).toEqual([{ name: 'src/cart.test.ts', counts: '6 tests', tests: [] }])
  })

  it('recognizes failed shell exits even when the tool succeeded', () => {
    expect(processFailed(tool({ output: '[stderr]\nOops\n[exit code: 2]' }))).toBe(true)
    expect(processFailed(tool({ output: '[stderr]\nwarning' }))).toBe(false)
    expect(processFailed(tool({ toolName: 'read', output: '[exit code: 2]' }))).toBe(false)
  })

  it('does not classify ordinary command logs as tests or stack traces', () => {
    const part = tool({ input: { command: 'printf hello' }, output: 'hello\n' })
    expect(testResultsOf(part.output)).toBeNull()
    expect(stackTraceOf('hello\nworld')).toBeNull()
    expect(exitCodeOf('[exit code: 0]')).toBe(0)
  })
})
