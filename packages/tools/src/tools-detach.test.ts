/**
 * 防回归：前台本地命令超时 / 手动转后台走同一个受管进程句柄。
 *
 * - 转后台只把等待方撤走，不重新 spawn、不杀进程；
 * - 后面的输出改投任务日志，工具结果返回任务 id；
 * - 接管失败才回落到超时杀进程；
 * - 远端后端不进入本地受管分支（仍走 backend.exec）。
 *
 * 这里把 `./managed-command` 整体替成可控假句柄：仓库测试边界不允许真的 spawn 进程。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceBackend } from '@fizz/contracts/workspace'
import type { AgentToolOptions } from './tools'

interface FakeRun {
  opts: {
    onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void
  }
  getOutput: () => { stdout: string; stderr: string; truncated: boolean }
  emit: (stream: 'stdout' | 'stderr', chunk: string) => void
  finish: (over: { exitCode?: number | null; reason?: 'exit' | 'aborted' | 'timeout' | 'error'; stdout?: string }) => void
  killCalls: Array<'aborted' | 'timeout' | undefined>
  detachAbortCalls: number
}

const harness = vi.hoisted(() => ({ runs: [] as FakeRun[] }))

vi.mock('./managed-command', () => ({
  startManagedCommand: vi.fn(async (command: string, _cwd: string, opts: { onOutput?: (s: 'stdout' | 'stderr', c: string) => void }) => {
    let stdout = 'started\n'
    let stderr = ''
    let listener = opts.onOutput
    let settled = false
    let resolveDone!: (r: unknown) => void
    const done = new Promise((resolve) => {
      resolveDone = resolve
    })
    const run: FakeRun = {
      opts,
      getOutput: () => ({ stdout, stderr, truncated: false }),
      emit: (stream, chunk) => {
        if (stream === 'stdout') stdout += chunk
        else stderr += chunk
        listener?.(stream, chunk)
      },
      finish: (over) => {
        if (settled) return
        settled = true
        resolveDone({
          stdout: over.stdout ?? stdout,
          stderr,
          exitCode: over.exitCode ?? 0,
          reason: over.reason ?? 'exit',
          truncated: false
        })
      },
      killCalls: [],
      detachAbortCalls: 0
    }
    harness.runs.push(run)
    return {
      startedAt: 1_000,
      done,
      kill: (reason?: 'aborted' | 'timeout') => {
        run.killCalls.push(reason)
        run.finish({ reason: reason ?? 'aborted', exitCode: null })
      },
      getOutput: run.getOutput,
      setOutputListener: (next: ((stream: 'stdout' | 'stderr', chunk: string) => void) | undefined) => {
        listener = next
      },
      detachAbort: () => {
        run.detachAbortCalls += 1
      }
    }
  })
}))

import { buildAgentTools } from './tools'

const ROOT = '/root'

function fakeBackend(kind: 'local' | 'remote' = 'local'): WorkspaceBackend {
  return {
    kind,
    root: ROOT,
    resolve: (p) => (p ? `${ROOT}/${p.replace(/^\/+/, '')}` : ROOT),
    rel: (abs) => (abs === ROOT ? '' : abs.replace(`${ROOT}/`, '')),
    join: (...parts) => parts.join('/').replace(/\/+/g, '/'),
    dirname: (p) => p.split('/').slice(0, -1).join('/') || '/',
    basename: (p) => p.split('/').pop() ?? p,
    stat: vi.fn(async () => ({ type: 'dir' as const, size: 0, mtimeMs: 0 })),
    readDir: vi.fn(async () => []),
    readFile: vi.fn(async () => Buffer.from('')),
    writeFile: vi.fn(async () => undefined),
    mkdirp: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    rename: vi.fn(async () => undefined),
    ignoreChecker: vi.fn(async () => () => false),
    search: vi.fn(async () => []),
    find: vi.fn(async () => []),
    exec: vi.fn(async () => ({
      stdout: 'backend-exec\n',
      stderr: '',
      exitCode: 0,
      reason: 'exit' as const,
      truncated: false
    }))
  }
}

async function invoke(backend: WorkspaceBackend, opts: Partial<AgentToolOptions>, input: unknown) {
  const tools = buildAgentTools(ROOT, { permissionMode: 'full', backend, ...opts })
  const entry = tools.run_command as unknown as {
    execute: (i: unknown, o: unknown) => Promise<unknown>
  }
  return String(await entry.execute(input, { toolCallId: 'call-1' }))
}

beforeEach(() => {
  harness.runs.length = 0
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('run_command · 本地前台转后台', () => {
  it('超时改为移交后台任务（不杀进程、不重新启动），返回任务 id', async () => {
    let adoptedRequest: unknown
    const onAdoptCommand = vi.fn(async (req: unknown) => {
      adoptedRequest = req
      return { id: 'task-timeout' }
    })
    const onCommandOutput = vi.fn()
    const promise = invoke(
      fakeBackend(),
      { onAdoptCommand, onCommandOutput },
      { command: 'npm test', timeoutMs: 1_000 }
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(harness.runs).toHaveLength(1)
    expect(onAdoptCommand).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1_000)
    const out = await promise
    const fake = harness.runs[0]!
    expect(onAdoptCommand).toHaveBeenCalledTimes(1)
    expect(adoptedRequest).toMatchObject({
      toolCallId: 'call-1',
      command: 'npm test',
      output: { stdout: 'started\n' }
    })
    expect(out).toContain('Timed out after 1000ms')
    expect(out).toContain('Task ID: task-timeout')
    expect(fake.killCalls).toEqual([])
    expect(fake.detachAbortCalls).toBe(1)
    expect(onCommandOutput).not.toHaveBeenCalled()
  })

  it('确认档下前台命令超时同样转后台（命令已审批过）', async () => {
    const onAdoptCommand = vi.fn(async () => ({ id: 'task-confirm' }))
    const promise = invoke(
      fakeBackend(),
      {
        permissionMode: 'confirm',
        requestConfirm: vi.fn(async () => true),
        onAdoptCommand
      },
      { command: 'npm test', timeoutMs: 1_000 }
    )
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await promise).toContain('Task ID: task-confirm')
    expect(harness.runs[0]!.killCalls).toEqual([])
  })

  it('手动转后台：同一进程继续跑，后续输出交给任务日志', async () => {
    let detachFn: (() => Promise<{ id: string } | null>) | undefined
    const logs: string[] = []
    const onCommandOutput = vi.fn()
    const promise = invoke(
      fakeBackend(),
      {
        onCommandOutput,
        onCommandStart: (_id, _stop, detach) => {
          detachFn = detach
        },
        onAdoptCommand: async (req) => {
          req.subscribe((_stream, chunk) => logs.push(chunk))
          return { id: 'task-detach' }
        }
      },
      { command: 'npm run build', timeoutMs: 10_000 }
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(detachFn).toBeTypeOf('function')
    const res = await detachFn!()
    expect(res).toEqual({ id: 'task-detach' })
    const out = await promise
    expect(out).toContain('moved to the background by the user')
    expect(out).toContain('Task ID: task-detach')

    const fake = harness.runs[0]!
    fake.emit('stdout', 'more output\n')
    expect(logs).toEqual(['more output\n'])
    expect(onCommandOutput).not.toHaveBeenCalled()
    expect(fake.killCalls).toEqual([])
    expect(harness.runs).toHaveLength(1)
  })

  it('接管失败时才回落到超时杀进程', async () => {
    const onAdoptCommand = vi.fn(async () => {
      throw new Error('no task registry')
    })
    const promise = invoke(
      fakeBackend(),
      { onAdoptCommand },
      { command: 'sleep 99', timeoutMs: 1_000 }
    )
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(1_000)
    const out = await promise
    expect(out).toContain('timed out')
    expect(harness.runs[0]!.killCalls).toEqual(['timeout'])
  })

  it('远端工作区不进本地受管分支', async () => {
    const backend = fakeBackend('remote')
    const onAdoptCommand = vi.fn(async () => ({ id: 'never' }))
    const out = await invoke(backend, { onAdoptCommand }, { command: 'pwd' })
    expect(out).toContain('backend-exec')
    expect(onAdoptCommand).not.toHaveBeenCalled()
    expect(harness.runs).toHaveLength(0)
    expect(backend.exec).toHaveBeenCalledTimes(1)
  })
})
