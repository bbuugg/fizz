/** 钉住终端 CLI agent 身份注入、hook token 校验、hook / OSC 7501 状态更新与退出收尾。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalAgentStatus } from '@fizz/workspace/terminal-agent'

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
  noteTerminalAgentInput,
  observeTerminalAgent,
  PROGRAM_STATUS_QUERY_REPLY,
  registerTerminalIdentity,
  setTerminalHookBaseUrl,
  verifyTerminalHookToken
} from './agent-status'

describe('terminal agent-status', () => {
  beforeEach(() => {
    mocks.tokens.clear()
    mocks.meta.clear()
    mocks.statuses.clear()
    mocks.markDirty.mockClear()
    setTerminalHookBaseUrl(null)
  })

  it('预设的 Hook、进程识别和 OSC 不会把配置实例改回内置 id', () => {
    const terminalId = 'profile'
    registerTerminalIdentity({ terminalId, agentId: 'review', agentName: 'Reviewer', launchedAgent: true })
    const instanceId = getTerminalAgentStatus(terminalId)?.instanceId
    observeTerminalAgent(terminalId, { source: 'process', agentId: 'claude' })
    applyTerminalHookEvent(terminalId, { event: 'working', agentId: 'claude' })
    expect(getTerminalAgentStatus(terminalId)).toMatchObject({ instanceId, agentId: 'review', signalSource: 'hook' })
    feedTerminalOutput(terminalId, '\u001b]7501;state=done:app=claude-code\u0007')
    expect(getTerminalAgentStatus(terminalId)).toMatchObject({ instanceId, agentId: 'review', agentName: 'Reviewer', signalSource: 'osc', state: 'done' })
  })

  it('启动后输入：提交前不接收启动画面的完成信号', () => {
    const terminalId = 'initializing'
    registerTerminalIdentity({ terminalId, agentId: 'custom', launchedAgent: true, initializing: true })
    applyTerminalHookEvent(terminalId, { event: 'done' })
    expect(getTerminalAgentStatus(terminalId)?.initializing).toBe(true)
    applyTerminalHookEvent(terminalId, { event: 'working' }, 'hook', { explicit: false })
    applyTerminalHookEvent(terminalId, { event: 'done', message: 'ok' })
    expect(getTerminalAgentStatus(terminalId)).toMatchObject({ state: 'done', message: 'ok' })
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
    expect(env.PI_PROGRAM_STATUS).toBe('1')
    expect(verifyTerminalHookToken('term-a', env.FIZZ_AGENT_HOOK_TOKEN)).toBe(true)
    expect(verifyTerminalHookToken('term-a', 'wrong')).toBe(false)
    expect(verifyTerminalHookToken('term-b', env.FIZZ_AGENT_HOOK_TOKEN)).toBe(false)
    expect(getTerminalAgentStatus('term-a')).toMatchObject({
      agentId: 'claude',
      agentName: 'Claude Code',
      state: 'waiting'
    })
  })

  it('hook 回调基址取 hook 监听端口登记值，不读环境变量', () => {
    setTerminalHookBaseUrl('http://127.0.0.1:7812/')
    const env = registerTerminalIdentity({ terminalId: 'term-reg' })
    expect(env.FIZZ_AGENT_HOOK_URL).toBe('http://127.0.0.1:7812/api/agent-hooks/term-reg')
    // 注销登记后退回主服务端口兜底
    setTerminalHookBaseUrl(null)
    const fallback = registerTerminalIdentity({ terminalId: 'term-reg-2' })
    expect(fallback.FIZZ_AGENT_HOOK_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/agent-hooks\/term-reg-2$/)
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
    expect(getTerminalAgentStatus('term-b')?.waitingForInput).toBe(true)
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

  it('Pi 不等 OSC 握手：环境声明 PI_PROGRAM_STATUS=1，状态帧驱动 working → done', () => {
    const env = registerTerminalIdentity({
      terminalId: 'term-pi-osc',
      workspaceId: 'w1',
      agentId: 'pi',
      agentName: 'Pi',
      launchedAgent: true
    })
    // ConPTY 会吞掉写回 PTY 输入的 OSC 应答，必须靠环境变量让 Pi 直接上报
    expect(env.PI_PROGRAM_STATUS).toBe('1')
    feedTerminalOutput('term-pi-osc', '\u001b]7501;state=working:app=pi\u001b\\')
    expect(getTerminalAgentStatus('term-pi-osc')).toMatchObject({ agentId: 'pi', state: 'working' })
    feedTerminalOutput('term-pi-osc', '\u001b]7501;state=done:app=pi\u001b\\')
    expect(getTerminalAgentStatus('term-pi-osc')).toMatchObject({ state: 'done' })
  })

  it('新开 Pi 终端启动即上报 idle：保持空闲而不是已完成，真正 done 才落已完成', () => {
    registerTerminalIdentity({
      terminalId: 'term-pi-start',
      workspaceId: 'w1',
      agentId: 'pi',
      agentName: 'Pi',
      launchedAgent: true
    })
    expect(getTerminalAgentStatus('term-pi-start')).toMatchObject({ state: 'waiting' })
    // Pi 启动时 ProgramStatusReporter 立刻上报 restingStatus=idle；不能当成一轮完成
    feedTerminalOutput('term-pi-start', '\u001b]7501;state=idle:app=pi\u001b\\')
    expect(getTerminalAgentStatus('term-pi-start')).toMatchObject({
      agentId: 'pi',
      state: 'idle',
      active: true
    })
    feedTerminalOutput('term-pi-start', '\u001b]7501;state=working:app=pi\u001b\\')
    expect(getTerminalAgentStatus('term-pi-start')).toMatchObject({ state: 'working' })
    feedTerminalOutput('term-pi-start', '\u001b]7501;state=done:app=pi\u001b\\')
    expect(getTerminalAgentStatus('term-pi-start')).toMatchObject({ state: 'done' })
  })

  it('OSC idle 与 done 区分：中断回 idle，hook 事件 idle 也不落已完成', () => {
    registerTerminalIdentity({ terminalId: 'term-osc-idle', agentId: 'pi', launchedAgent: true })
    feedTerminalOutput('term-osc-idle', '\u001b]7501;state=working:app=pi\u001b\\')
    feedTerminalOutput('term-osc-idle', '\u001b]7501;state=idle:app=pi\u001b\\')
    expect(getTerminalAgentStatus('term-osc-idle')).toMatchObject({ state: 'idle' })
    applyTerminalHookEvent('term-osc-idle', { event: 'idle', agentId: 'pi' })
    expect(getTerminalAgentStatus('term-osc-idle')).toMatchObject({ state: 'idle' })
    applyTerminalHookEvent('term-osc-idle', { event: 'done', agentId: 'pi' })
    expect(getTerminalAgentStatus('term-osc-idle')).toMatchObject({ state: 'done' })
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

  it('强证据不被弱标题覆盖身份，也不会被标题复位误清（Pi 切 context 场景）', () => {
    registerTerminalIdentity({ terminalId: 'term-rank', workspaceId: 'w1' })
    observeTerminalAgent('term-rank', { agentId: 'codex', source: 'process' })
    // 标题写着 claude 也不能覆盖进程识别出的 codex
    feedTerminalOutput('term-rank', '\u001b]0;✳ Claude Code\u0007')
    expect(getTerminalAgentStatus('term-rank')).toMatchObject({ agentId: 'codex', active: true })
    // 标题连续两次不再指向 agent，也不能清掉进程 / hook / OSC 身份
    feedTerminalOutput('term-rank', '\u001b]0;bash\u0007')
    feedTerminalOutput('term-rank', '\u001b]2;/home/me/project\u0007')
    expect(getTerminalAgentStatus('term-rank')).toMatchObject({ agentId: 'codex', active: true })
    // 真正的进程退出仍然可以清
    markTerminalAgentGone('term-rank', 'process')
    expect(getTerminalAgentStatus('term-rank')).toMatchObject({ active: false })
  })

  it('输出活跃度兜底：刚打开没有输入时的启动画面 / 重绘不算工作中', () => {
    vi.useFakeTimers()
    try {
      registerTerminalIdentity({ terminalId: 'term-out', agentId: 'codebuddy', launchedAgent: true })
      expect(getTerminalAgentStatus('term-out')).toMatchObject({ state: 'waiting' })
      // 启动 banner 输出不是用户输入触发的：保持等待中
      feedTerminalOutput('term-out', 'CodeBuddy ready\r\n')
      expect(getTerminalAgentStatus('term-out')).toMatchObject({ state: 'waiting' })
      // 输入后才把后续输出算成工作中
      noteTerminalAgentInput('term-out', 'fix bug\r')
      feedTerminalOutput('term-out', 'Thinking...')
      expect(getTerminalAgentStatus('term-out')).toMatchObject({ state: 'working' })
      vi.advanceTimersByTime(1800)
      expect(getTerminalAgentStatus('term-out')).toMatchObject({ state: 'waiting' })
      // 空闲后的 TUI 重绘（没有新输入）不再翻回工作中
      feedTerminalOutput('term-out', 'repaint')
      expect(getTerminalAgentStatus('term-out')).toMatchObject({ state: 'waiting' })
      // hook / OSC 显式通道一旦出现，输出活跃度不再覆盖状态
      applyTerminalHookEvent('term-out', { event: 'done', agentId: 'codebuddy' })
      noteTerminalAgentInput('term-out', '/status\r')
      feedTerminalOutput('term-out', 'redraw')
      expect(getTerminalAgentStatus('term-out')).toMatchObject({ state: 'done' })
    } finally {
      markTerminalAgentGone('term-out', 'process')
      vi.useRealTimers()
    }
  })

  it('编排 worker_send 重开一轮不把无 hook agent 标成显式通道（Pi 第二轮仍靠输出空闲收尾）', () => {
    vi.useFakeTimers()
    try {
      registerTerminalIdentity({
        terminalId: 'term-pi-resume',
        agentId: 'pi',
        agentName: 'Pi',
        launchedAgent: true,
        prompt: 'first'
      })
      feedTerminalOutput('term-pi-resume', 'first answer')
      vi.advanceTimersByTime(1800)
      expect(getTerminalAgentStatus('term-pi-resume')).toMatchObject({ state: 'waiting' })
      // worker_send 重开第二轮
      applyTerminalHookEvent(
        'term-pi-resume',
        { event: 'working', prompt: 'second' },
        'hook',
        { explicit: false }
      )
      noteTerminalAgentInput('term-pi-resume', 'second')
      feedTerminalOutput('term-pi-resume', 'second answer')
      expect(getTerminalAgentStatus('term-pi-resume')).toMatchObject({ state: 'working' })
      vi.advanceTimersByTime(1800)
      expect(getTerminalAgentStatus('term-pi-resume')).toMatchObject({ state: 'waiting' })
    } finally {
      markTerminalAgentGone('term-pi-resume', 'process')
      vi.useRealTimers()
    }
  })

  it('启动即带 prompt 的 agent（无 hook）仍走输出活跃度兜底', () => {
    vi.useFakeTimers()
    try {
      registerTerminalIdentity({
        terminalId: 'term-prompt',
        agentId: 'gemini',
        agentName: 'Gemini',
        launchedAgent: true,
        prompt: 'do it'
      })
      expect(getTerminalAgentStatus('term-prompt')).toMatchObject({ state: 'working' })
      feedTerminalOutput('term-prompt', 'working on it')
      expect(getTerminalAgentStatus('term-prompt')).toMatchObject({ state: 'working' })
      vi.advanceTimersByTime(1800)
      expect(getTerminalAgentStatus('term-prompt')).toMatchObject({ state: 'waiting' })
    } finally {
      markTerminalAgentGone('term-prompt', 'process')
      vi.useRealTimers()
    }
  })

  it('没有输入时的纯标题 / 转义序列更新不算可见输出', () => {
    vi.useFakeTimers()
    try {
      registerTerminalIdentity({ terminalId: 'term-escape', agentId: 'pi', launchedAgent: true })
      noteTerminalAgentInput('term-escape', 'hello\r')
      feedTerminalOutput('term-escape', '\u001b]0;π: context\u0007')
      expect(getTerminalAgentStatus('term-escape')).toMatchObject({ state: 'waiting' })
      feedTerminalOutput('term-escape', '\u001b[2Kvisible output')
      expect(getTerminalAgentStatus('term-escape')).toMatchObject({ state: 'working' })
    } finally {
      markTerminalAgentGone('term-escape', 'process')
      vi.useRealTimers()
    }
  })

  it('hook / launch 身份可被 shell 提示符与显式退出事件清掉', () => {
    registerTerminalIdentity({ terminalId: 'term-hook', workspaceId: 'w1' })
    applyTerminalHookEvent('term-hook', { event: 'working', agentId: 'claude' })
    expect(getTerminalAgentStatus('term-hook')).toMatchObject({ agentId: 'claude', active: true })
    // shell 回到提示符（OSC 133;A）不能因为身份来自 hook 就被挡住
    feedTerminalOutput('term-hook', '\u001b]133;A\u0007')
    expect(getTerminalAgentStatus('term-hook')).toMatchObject({ active: false })

    registerTerminalIdentity({ terminalId: 'term-launch', agentId: 'codebuddy', launchedAgent: true })
    expect(getTerminalAgentStatus('term-launch')).toMatchObject({ active: true })
    markTerminalAgentGone('term-launch', 'osc')
    expect(getTerminalAgentStatus('term-launch')).toMatchObject({ active: false })
  })
})
