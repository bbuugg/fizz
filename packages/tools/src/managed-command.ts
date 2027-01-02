/**
 * 受管命令进程：前台 `run_command` 用的可接管进程封装。
 *
 * 与 `localExec` 共用同一套 shell 判定 / 沙箱 / 解码 / 杀进程树语义，但把「进程还在跑」
 * 与「调用方还在等」拆开：调用方（前台 tool-call）可以先走，进程移交给任务登记表继续跑。
 * 超时转后台、手动转后台都走这条同一个进程句柄，避免另起一份 spawn 造成进程泄漏。
 */
import { spawn } from 'node:child_process'
import type { WorkspaceExecResult, WorkspaceExecReason } from '@fizz/workspace/workspace'
import type { SandboxPolicy } from '@fizz/workspace/workspace'
import type { AgentCommandShell } from '@fizz/workspace/prefs'
import { createAnsiStripper } from './ansi'
import { createOutputDecoder } from './output-decoder'
import { killChild, MAX_CMD_CAPTURE, resolveShellSpawn } from './backend'
import { classifyConfinedRun, sandbox } from './sandbox'
import type { ConfinedArgv } from './sandbox'

export interface ManagedCommandHandle {
  startedAt: number
  /** 进程收场（自然退出 / 被中止 / 超时被杀 / 启动失败） */
  done: Promise<WorkspaceExecResult>
  /** 杀整棵进程树；`reason` 决定返回结果里的结束原因（缺省 aborted） */
  kill: (reason?: 'aborted' | 'timeout') => void
  /** 当前已捕获的输出（已解码的完整行；解码器里尚未成行的残留要到进程收场才吐出） */
  getOutput: () => { stdout: string; stderr: string; truncated: boolean }
  /**
   * 换掉实时输出监听（转后台时把后续输出从工具卡改投任务日志）。
   * 只接管**之后**的增量，已有输出用 `getOutput` 对齐。
   */
  setOutputListener: (
    listener: ((stream: 'stdout' | 'stderr', chunk: string) => void) | undefined
  ) => void
  /** 脱离调用方的 abortSignal（显式转后台后不再受本轮停止影响） */
  detachAbort: () => void
}

export async function startManagedCommand(
  command: string,
  cwd: string,
  opts: {
    signal?: AbortSignal
    sandbox?: SandboxPolicy
    /** 用户选的 shell（`fizz.web.commandShell`）；不传 = 自动判定 */
    shell?: AgentCommandShell
    onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void
    maxBytes?: number
  } = {}
): Promise<ManagedCommandHandle> {
  const { shellCmd, shellArgs, env, isWin } = resolveShellSpawn(command, {
    sandboxed: opts.sandbox !== undefined,
    ...(opts.shell ? { shell: opts.shell } : {})
  })
  const maxBytes = opts.maxBytes ?? MAX_CMD_CAPTURE
  const startedAt = Date.now()
  let listener = opts.onOutput
  const setOutputListener = (
    next: ((stream: 'stdout' | 'stderr', chunk: string) => void) | undefined
  ): void => {
    listener = next
  }

  const immediate = (result: WorkspaceExecResult): ManagedCommandHandle => ({
    startedAt,
    done: Promise.resolve(result),
    kill: () => undefined,
    getOutput: () => ({
      stdout: result.stdout,
      stderr: result.stderr,
      truncated: result.truncated
    }),
    setOutputListener,
    detachAbort: () => undefined
  })

  let argv = [shellCmd, ...shellArgs]
  let confinement: { policy: SandboxPolicy; facts: ConfinedArgv } | undefined
  if (opts.sandbox) {
    if (opts.signal?.aborted) {
      return immediate({ stdout: '', stderr: '', exitCode: null, reason: 'aborted', truncated: false })
    }
    try {
      const facts = await sandbox.confine(argv, opts.sandbox, opts.signal ? { signal: opts.signal } : {})
      argv = facts.argv
      confinement = { policy: opts.sandbox, facts }
    } catch (err) {
      if (opts.signal?.aborted) {
        return immediate({ stdout: '', stderr: '', exitCode: null, reason: 'aborted', truncated: false })
      }
      return immediate({
        stdout: '',
        stderr: '',
        exitCode: null,
        reason: 'error',
        error: err instanceof Error ? err.message : String(err),
        truncated: false
      })
    }
  }

  const child = spawn(argv[0], argv.slice(1), {
    cwd,
    env: confinement?.facts.env ? { ...env, ...confinement.facts.env } : env,
    windowsHide: true,
    ...(isWin ? {} : { detached: true })
  })
  let stdout = ''
  let stderr = ''
  let truncated = false
  let settled = false
  let ignoreAbort = false
  let resolveDone!: (result: WorkspaceExecResult) => void
  const done = new Promise<WorkspaceExecResult>((resolve) => {
    resolveDone = resolve
  })
  const cleanStdout = createAnsiStripper()
  const cleanStderr = createAnsiStripper()
  const decodeStdout = createOutputDecoder()
  const decodeStderr = createOutputDecoder()
  const cleanFns = {
    stdout: (chunk: string): string => cleanStdout(chunk),
    stderr: (chunk: string): string => cleanStderr(chunk)
  } as const

  const finish = (
    reason: WorkspaceExecReason,
    exitCode?: number | null,
    error?: string
  ): void => {
    if (settled) return
    settled = true
    opts.signal?.removeEventListener('abort', onAbort)
    const tailOut = decodeStdout.flush()
    if (tailOut) {
      stdout += tailOut
      listener?.('stdout', cleanFns.stdout(tailOut))
    }
    const tailErr = decodeStderr.flush()
    if (tailErr) {
      stderr += tailErr
      listener?.('stderr', cleanFns.stderr(tailErr))
    }
    const outcome =
      confinement && reason === 'exit'
        ? classifyConfinedRun(
            exitCode ?? null,
            stderr,
            confinement.facts.denialSignatures,
            confinement.facts.runnerFailureRules
          )
        : undefined
    const sandboxResult =
      outcome && confinement
        ? {
            mode: confinement.policy.mode,
            denied: outcome.denied,
            ...(outcome.runnerFailed ? { runnerFailed: outcome.runnerFailed } : {})
          }
        : undefined
    resolveDone({
      stdout,
      stderr,
      exitCode: exitCode ?? null,
      reason,
      error,
      truncated,
      ...(sandboxResult ? { sandbox: sandboxResult } : {})
    })
  }

  const kill = (reason: 'aborted' | 'timeout' = 'aborted'): void => {
    if (settled) return
    killChild(child, isWin)
    const timer = setTimeout(() => killChild(child, isWin), 600)
    timer.unref?.()
    finish(reason)
  }

  const onAbort = (): void => {
    if (ignoreAbort) return
    kill('aborted')
  }
  if (opts.signal) {
    if (opts.signal.aborted) onAbort()
    else opts.signal.addEventListener('abort', onAbort, { once: true })
  }

  child.stdout?.on('data', (d: Buffer) => {
    if (settled) return
    const chunk = decodeStdout.decode(d)
    if (!chunk) return
    stdout += chunk
    if (stdout.length > maxBytes) {
      stdout = stdout.slice(-maxBytes)
      truncated = true
    }
    listener?.('stdout', cleanFns.stdout(chunk))
  })
  child.stderr?.on('data', (d: Buffer) => {
    if (settled) return
    const chunk = decodeStderr.decode(d)
    if (!chunk) return
    stderr += chunk
    if (stderr.length > maxBytes) {
      stderr = stderr.slice(-maxBytes)
      truncated = true
    }
    listener?.('stderr', cleanFns.stderr(chunk))
  })
  child.on('error', (err) => finish('error', null, err.message))
  child.on('exit', (code) => finish('exit', code))

  return {
    startedAt,
    done,
    kill,
    getOutput: () => ({ stdout, stderr, truncated }),
    setOutputListener,
    detachAbort: () => {
      ignoreAbort = true
      opts.signal?.removeEventListener('abort', onAbort)
    }
  }
}
