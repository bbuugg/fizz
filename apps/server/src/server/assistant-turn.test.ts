/** 防回归：终端助手必须使用服务端设置的工具步数预算，不能静默落回 Agent 缺省值。 */
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  runAgent: vi.fn().mockResolvedValue({ finishReason: 'done' }),
  run: { requestId: 'req-a', controller: new AbortController(), commandStops: new Map(), commandDetaches: new Map(), permissionMode: 'confirm' }
}))
vi.mock('@fizz/agent', () => ({ runAgent: mocks.runAgent, defaultContextWindowFromEnv: () => 128000 }))
vi.mock('@fizz/workspace', () => ({ appLog: { error: vi.fn() } }))
vi.mock('./state', () => ({
  domain: {
    listModels: () => [{ id: 'config', models: [{ id: 'model' }] }],
    resolveModelConfig: () => ({ model: 'model', models: [{ id: 'model' }] })
  },
  markDirty: vi.fn()
}))
vi.mock('./plugin-models', () => ({ refreshPluginModels: vi.fn().mockResolvedValue(undefined) }))
vi.mock('./prefs', () => ({ agentPrefs: () => ({ maxSteps: 3, maxRetries: 2, permissionMode: 'confirm' }) }))
vi.mock('./confirm-gate', () => ({ createConfirmGate: () => ({ requestConfirm: vi.fn(), releaseAll: vi.fn() }) }))
vi.mock('./client-tool-gate', () => ({
  createClientToolGate: () => ({ releaseAll: vi.fn() }), buildClientToolset: () => ({})
}))
vi.mock('./chat-run', () => ({
  createRun: () => mocks.run, reserveConversationRunStart: () => true,
  releaseConversationRunStart: vi.fn(), emit: vi.fn(), finishRun: vi.fn()
}))
import { startAssistantTurn } from './assistant-turn'

describe('startAssistantTurn', () => {
  it('将服务端设置的最大步数传给 runAgent', async () => {
    const result = await startAssistantTurn({ sessionId: 'asst-a', text: '查看', scope: 'terminal', clientTools: [{ name: 'read_terminal_output' }] })
    expect(result.ok).toBe(true)
    expect(mocks.runAgent).toHaveBeenCalledWith(expect.objectContaining({ maxSteps: 3 }))
  })
})
