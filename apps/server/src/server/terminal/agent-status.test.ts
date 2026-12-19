/** 钉住终端 CLI agent 身份注入、hook token 校验、hook / OSC 7501 状态更新与退出收尾。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalAgentStatus } from '@fizz/contracts'

const mocks = vi.hoisted(() => ({
  tokens: new Map<string, string>(),
  meta: new Map<string, Record<string, unknown>>(),
  statuses: new Map<string, TerminalAgentStatus>(),
  markDirty: vi.fn()
}))

vi.mock('../state', () => ({
  terminalHookTokens: mocks.tokens,
  terminalHookMeta: mocks.meta,
  terminalAgentStatuses: mocks.statuses,
  markDirty: mocks.markDirty
}))

import {
  applyTerminalHookEvent,
  feedTerminalOutput,
  finishTerminalAgentStatus,
  getTerminalAgentStatus,
  markTerminalAgentGone,
  observeTerminalAgent,
  PROGRAM_STATUS_QUERY_REPLY,
  registerTerminalIdentity,
  verifyTerminalHookToken
} from './agent-status'

describe('terminal agent-status', () => {
  beforeEach(() => {
    mocks.tokens.clear()
    mocks.meta.clear()
    mocks.statuses.clear()
    mocks.markDirty.mockClear()
  })

  it('启动时签发终端身份环境变量与逐终端 hook token', () => {
    const env = registerTerminalIdentity({
      terminalId: 'term-a',
      workspaceId: 'w1',
      conversationId: 'c1',
      agentId: 'claude',
      agentName: 'Claude Code',
      launchedAgent: true
    })
    expect(env.FIZZ_TERMINAL_ID).toBe('term-a')
    expect(env.FIZZ_WORKSPACE_ID).toBe('w1')
    expect(env.FIZZ_CONVERSATION_ID).toBe('c1')
    expect(env.FIZZ_AGENT_ID).toBe('claude')
    expect(env.FIZZ_AGENT_HOOK_URL).toContain('/api/agent-hooks/term-a')
    expect(verifyTerminalHookToken('term-a', env.FIZZ_AGENT_HOOK_TOKEN)).toBe(true)
    expect(verifyTerminalHookToken('term-a', 'wrong')).toBe(false)
    expect(verifyTerminalHookToken('term-b', env.FIZZ_AGENT_HOOK_TOKEN)).toBe(false)
    expect(getTerminalAgentStatus('term-a')).toMatchObject({
      agentId: 'claude',
      agentName: 'Claude Code',
      state: 'waiting'
    })
  })

  it('hook 事件更新状态并保留元信息，OSC 7501 也能驱动状态', () => {
    registerTerminalIdentity({ terminalId: 'term-b', workspaceId: 'w1', agentId: 'codex', launchedAgent: true, prompt: 'do it' })
    applyTerminalHookEvent('term-b', { event: 'tool', tool: 'bash', model: 'gpt-5' })
    expect(getTerminalAgentStatus('term-b')).toMatchObject({
      state: 'working',
      tool: 'bash',
      model: 'gpt-5',
      prompt: 'do it'
    })
    feedTerminalOutput('term-b', '\u001b]7501;{"state":"waiting","message":"approval needed","agent":"codex"}\u0007')
    expect(getTerminalAgentStatus('term-b')).toMatchObject({
      state: 'waiting',
      message: 'approval needed'
    })
    expect(mocks.markDirty).toHaveBeenCalledWith(['terminalAgents'])
  })

  it('agent-exit 标记把状态置为已退出且不再被 shell 输出重新激活', () => {
    registerTerminalIdentity({ terminalId: 'term-d', agentId: 'codex', agentName: 'Codex CLI', launchedAgent: true, prompt: 'go' })
    expect(getTerminalAgentStatus('term-d')?.active).toBe(true)
    feedTerminalOutput('term-d', '\u001b]7501;{"event":"agent-exit","exitCode":0}\u0007')
    expect(getTerminalAgentStatus('term-d')).toMatchObject({ state: 'done', active: false })
    // 退出后的 shell 提示符输出不能把标签重新点亮成 working
    feedTerminalOutput('term-d', '$ ')
    expect(getTerminalAgentStatus('term-d')).toMatchObject({ state: 'done', active: false })
  })

  it('进程退出收尾并撤销 token，非零退出记 error', () => {
    const env = registerTerminalIdentity({ terminalId: 'term-c', agentId: 'gemini', launchedAgent: true, prompt: 'go' })
    const token = env.FIZZ_AGENT_HOOK_TOKEN
    finishTerminalAgentStatus('term-c', 2)
    expect(verifyTerminalHookToken('term-c', token)).toBe(false)
    expect(getTerminalAgentStatus('term-c')).toMatchObject({ state: 'error', active: false })
  })

  it('真实 OSC 7501 协议格式：按 state/app 登记身份并更新状态', () => {
    registerTerminalIdentity({ terminalId: 'term-spec', workspaceId: 'w1' })
    const msg = Buffer.from('approval needed').toString('base64')
    feedTerminalOutput(
      'term-spec',
      `\u001b]7501;state=working:app=claude-code:msg=${msg}\u0007`
    )
    expect(getTerminalAgentStatus('term-spec')).toMatchObject({
      agentId: 'claude',
      agentName: 'Claude Code',
      state: 'working',
      message: 'approval needed',
      active: true
    })
    // 子记录（带 id）不改变根状态
    feedTerminalOutput('term-spec', '\u001b]7501;id=tool-1:state=error:app=claude-code\u0007')
    expect(getTerminalAgentStatus('term-spec')).toMatchObject({ state: 'working' })
  })

  it('收到 OSC 7501 探测询问时返回终端能力应答', () => {
    const reply = feedTerminalOutput('term-q', '\u001b]7501;?\u0007')
    expect(reply).toBe(PROGRAM_STATUS_QUERY_REPLY)
    expect(reply).toContain('states=idle,working,done,blocked,error')
    // 分片到达也能拼出应答
    expect(feedTerminalOutput('term-q2', '\u001b]7501;?')).toBeUndefined()
    expect(feedTerminalOutput('term-q2', '\u001b\\')).toBe(PROGRAM_STATUS_QUERY_REPLY)
  })

  it('OSC 7501 clear 撤销活跃身份', () => {
    registerTerminalIdentity({ terminalId: 'term-clear', workspaceId: 'w1' })
    feedTerminalOutput('term-clear', '\u001b]7501;state=working:app=codex\u0007')
    expect(getTerminalAgentStatus('term-clear')).toMatchObject({ agentId: 'codex', active: true })
    feedTerminalOutput('term-clear', '\u001b]7501;state=clear\u0007')
    expect(getTerminalAgentStatus('term-clear')).toMatchObject({ active: false })
  })

  it('终端标题识别手动启动的 agent，标题消失两次后退出', () => {
    registerTerminalIdentity({ terminalId: 'term-title', workspaceId: 'w1' })
    feedTerminalOutput('term-title', '\u001b]0;✳ Claude Code\u0007')
    expect(getTerminalAgentStatus('term-title')).toMatchObject({
      agentId: 'claude',
      agentName: 'Claude Code',
      active: true
    })
    // 一次标题切换可能是瞬时闪烁，不立刻清
    feedTerminalOutput('term-title', '\u001b]0;bash\u0007')
    expect(getTerminalAgentStatus('term-title')).toMatchObject({ active: true })
    feedTerminalOutput('term-title', '\u001b]2;/home/me/project\u0007')
    expect(getTerminalAgentStatus('term-title')).toMatchObject({ active: false })
  })

  it('强证据（进程 / hook）不被弱标题覆盖或清除', () => {
    registerTerminalIdentity({ terminalId: 'term-rank', workspaceId: 'w1' })
    observeTerminalAgent('term-rank', { agentId: 'codex', source: 'process' })
    // 标题写着 claude 也不能覆盖进程识别出的 codex
    feedTerminalOutput('term-rank', '\u001b]0;✳ Claude Code\u0007')
    expect(getTerminalAgentStatus('term-rank')).toMatchObject({ agentId: 'codex', active: true })
    // 标题消失不能清掉进程身份
    markTerminalAgentGone('term-rank', 'title')
    expect(getTerminalAgentStatus('term-rank')).toMatchObject({ agentId: 'codex', active: true })
    // 进程退出可以清
    markTerminalAgentGone('term-rank', 'process')
    expect(getTerminalAgentStatus('term-rank')).toMatchObject({ active: false })
  })
})
