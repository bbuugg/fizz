/**
 * 防回归：Agent 任务桥接与会话作用域、前台命令接管的结果/日志/取消链路。
 *
 * 任务表是进程内单例：每个用例用独立 id，结束后清空已结束任务。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceExecResult } from '@fizz/contracts/workspace'
import type { AdoptCommandRequest } from '@fizz/tools'
import {
  adoptAgentCommand,
  createAgentTaskBridge
} from './agent-tasks'
import {
  cancelBackgroundTask,
  clearFinishedBackgroundTasks,
  waitForBackgroundTasks
} from './background-tasks'
import {
  clearConversationNotices,
  consumeConversationNotice,
  listPendingConversationNoticeIds,
  queueConversationNotice,
  takePendingNoticeMessageForSteer
} from './conversation-notices'

afterEach(() => {
  clearFinishedBackgroundTasks()
  clearConversationNotices()
})

function makeAdoptReq(overrides: Partial<AdoptCommandRequest> = {}) {
  let resolveWait!: (result: WorkspaceExecResult) => void
  const wait = new Promise<WorkspaceExecResult>((resolve) => {
    resolveWait = resolve
  })
  const listeners: Array<(stream: 'stdout' | 'stderr', chunk: string) => void> = []
  const kill = vi.fn(() => {
    resolveWait({ stdout: '', stderr: '', exitCode: null, reason: 'aborted', truncated: false })
  })
  const req: AdoptCommandRequest = {
    toolCallId: 'call-1',
    command: 'npm test',
    cwd: '/workspace',
    title: 'npm test',
    startedAt: Date.now(),
    output: { stdout: 'line1\n', stderr: '', truncated: false },
    wait,
    kill,
    subscribe: (listener) => {
      listeners.push(listener)
    },
    ...overrides
  }
  return { req, resolveWait, listeners, kill }
}

describe('conversation-notices · 运行中通知插话', () => {
  it('待投递的 worker 通知可被取成当前轮插话消息并消费，不会重复通知', () => {
    queueConversationNotice({
      kind: 'worker',
      conversationId: 'sess-band',
      id: 'disp-b',
      taskId: 'task-b',
      title: 'B',
      status: 'completed',
      result: 'B done',
      reusable: true,
      createdAt: Date.now()
    })
    expect(listPendingConversationNoticeIds('sess-band', 'worker')).toEqual(['disp-b'])
    const msg = takePendingNoticeMessageForSteer('sess-band')
    expect(msg).not.toBeNull()
    expect(msg?.id).toMatch(/^u-/)
    const text = (msg?.parts ?? [])
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
    expect(text).toContain('[worker 通知]')
    expect(text).toContain('disp-b')
    expect(text).toContain('B done')
    expect(listPendingConversationNoticeIds('sess-band', 'worker')).toEqual([])
    expect(takePendingNoticeMessageForSteer('sess-band')).toBeNull()
  })

  it('只消费当前会话的通知，不误伤其他会话', () => {
    queueConversationNotice({
      kind: 'worker',
      conversationId: 'sess-other',
      id: 'disp-other',
      taskId: 'task-other',
      status: 'completed',
      result: 'other done',
      createdAt: Date.now()
    })
    expect(takePendingNoticeMessageForSteer('sess-band')).toBeNull()
    expect(listPendingConversationNoticeIds('sess-other', 'worker')).toEqual(['disp-other'])
  })
})

describe('adoptAgentCommand · 前台命令转后台', () => {
  it('初始输出与后续输出写进任务日志，结束后保存结果正文', async () => {
    const { req, resolveWait, listeners } = makeAdoptReq()
    const { id } = adoptAgentCommand('sess-1', req, 60_000)
    // 前台命令转后台沿用 toolCallId 当任务 id，与子智能体任务格式一致
    expect(id).toBe('call-1')
    expect(listeners).toHaveLength(1)
    listeners[0]!('stdout', 'line2\n')
    listeners[0]!('stderr', 'warn\n')
    resolveWait({
      stdout: 'line1\nline2\n',
      stderr: 'warn\n',
      exitCode: 0,
      reason: 'exit',
      truncated: false
    })
    await waitForBackgroundTasks([id], 'all', 1_000)

    const bridge = createAgentTaskBridge('sess-1')
    const detail = bridge.getTaskDetail(id)
    expect(detail?.task.status).toBe('done')
    expect(detail?.task.kind).toBe('agent-command')
    expect(detail?.result).toContain('line1')
    expect(detail?.result).toContain('line2')
    expect(detail?.logs.map((line) => line.text)).toEqual(
      expect.arrayContaining(['$ npm test', 'line1', 'line2', 'warn'])
    )
  })

  it('退出码非 0 标记 failed 并保留尾输出', async () => {
    const { req, resolveWait, listeners } = makeAdoptReq({ command: 'false', title: 'false' })
    const { id } = adoptAgentCommand('sess-1', req, 60_000)
    listeners[0]!('stdout', 'boom\n')
    resolveWait({
      stdout: 'line1\nboom\n',
      stderr: '',
      exitCode: 2,
      reason: 'exit',
      truncated: false
    })
    await waitForBackgroundTasks([id], 'all', 1_000)
    const detail = createAgentTaskBridge('sess-1').getTaskDetail(id)
    expect(detail?.task.status).toBe('failed')
    expect(detail?.task.error).toContain('2')
    expect(detail?.result).toContain('boom')
  })

  it('取消任务会杀进程，终态是 canceled', async () => {
    const { req, kill } = makeAdoptReq()
    const { id } = adoptAgentCommand('sess-1', req, 60_000)
    const view = await cancelBackgroundTask(id)
    expect(kill).toHaveBeenCalledTimes(1)
    expect(view?.status).toBe('canceled')
  })
})

describe('createAgentTaskBridge · 会话作用域', () => {
  it('另一条会话看不到、也取消不了本会话的子智能体任务', async () => {
    const bridge = createAgentTaskBridge('sess-a')
    const other = createAgentTaskBridge('sess-b')
    bridge.startSubagentTask({
      id: 'sub-scope',
      subagentId: 'explorer',
      name: '侦察',
      summary: '找入口',
      task: '找入口',
      startedAt: Date.now(),
      run: async () => ({ result: '结论' })
    })
    // 附着在当前轮次的子智能体不算后台任务，不进任务清单；显式 detach 后才出现
    expect(bridge.listTasks().some((task) => task.id === 'sub-scope')).toBe(false)
    await bridge.waitTasks(['sub-scope'], 'all', 1_000)
    expect(bridge.getTaskDetail('sub-scope')?.result).toBe('结论')
    expect(other.getTaskDetail('sub-scope')).toBeNull()
    expect(await other.cancelTask('sub-scope')).toBeNull()
    expect(other.listTasks()).toEqual([])
  })

  it('子智能体默认附着当前轮次，显式 detach 后解除附着', () => {
    const bridge = createAgentTaskBridge('sess-c')
    const handle = bridge.startSubagentTask({
      id: 'sub-attach',
      subagentId: 'explorer',
      name: '侦察',
      summary: '',
      task: '干活',
      startedAt: Date.now(),
      run: async () => ({})
    })
    expect(handle.isAttachedToTurn()).toBe(true)
    handle.detach()
    expect(handle.isAttachedToTurn()).toBe(false)
  })

  it('acknowledgeTaskResult 只清本会话的完成通知，不误伤其他会话同名任务', () => {
    queueConversationNotice({
      kind: 'subagent',
      conversationId: 'sess-a',
      id: 'sub-ack',
      title: '侦察',
      status: 'done',
      result: '结论',
      createdAt: Date.now()
    })
    queueConversationNotice({
      kind: 'subagent',
      conversationId: 'sess-b',
      id: 'sub-ack',
      title: '侦察',
      status: 'done',
      result: '结论',
      createdAt: Date.now()
    })
    createAgentTaskBridge('sess-a').acknowledgeTaskResult?.(['sub-ack'])
    expect(consumeConversationNotice('subagent', 'sub-ack', 'sess-a')).toBe(false)
    expect(consumeConversationNotice('subagent', 'sub-ack', 'sess-b')).toBe(true)
  })

  it('acknowledgeTaskResult 同时清掉后台命令的完成通知', () => {
    queueConversationNotice({
      kind: 'command',
      conversationId: 'sess-a',
      id: 'cmd-ack',
      title: '构建',
      status: 'done',
      result: '构建成功',
      createdAt: Date.now()
    })
    queueConversationNotice({
      kind: 'command',
      conversationId: 'sess-b',
      id: 'cmd-ack',
      title: '构建',
      status: 'done',
      result: '构建成功',
      createdAt: Date.now()
    })
    createAgentTaskBridge('sess-a').acknowledgeTaskResult?.(['cmd-ack'])
    expect(consumeConversationNotice('command', 'cmd-ack', 'sess-a')).toBe(false)
    expect(consumeConversationNotice('command', 'cmd-ack', 'sess-b')).toBe(true)
  })
})
