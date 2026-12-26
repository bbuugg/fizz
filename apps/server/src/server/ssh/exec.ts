/**
 * 远端工作区的**命令执行**：按主机池化长连接，一条命令一个 exec 通道。
 *
 * 与 `SftpService` 分开各用一条连接（而不是共用）：SFTP 的 64KB 分片池很成熟，
 * 把 exec 的流塞进同一条通道只会让两边的空闲回收互相牵制；ssh2 一条连接本来就能
 * 多路复用多个 channel，这里池化的是「连接」，不是「通道」。
 *
 * 生命周期：
 * - 每台主机懒建一条 `connectWithJumps` 长连接，空闲 5 分钟关闭；
 * - 删除 SSH 主机时 `dispose(hostId)`，进程退出时 `disposeAll()`；
 * - 命令在执行中被中止 / 超时：按 pid 文件打**进程组**，2 秒后补 `KILL`。
 *
 * 输出与本地 `localExec` 同一套形状：`stdout / stderr / exitCode / reason / truncated`，
 * 缓冲上限内保留**最后** `maxBytes` 字符（与本地截尾一致），不因为输出长就杀进程。
 */
import { randomUUID } from 'node:crypto'
import type { Client, ClientChannel } from 'ssh2'
import type { WorkspaceExecOptions, WorkspaceExecResult } from '@fizz/contracts/workspace'
import { createAnsiStripper, createOutputDecoder } from '@fizz/tools'
import { appLog } from '@fizz/workspace'
import { domain } from '../state'
import { connectWithJumps } from './connect'
import { buildCleanupScript, buildExecScript, buildKillScript } from './remote-command'

/** 闲置多久回收连接（与 SFTP 池同一量级；太短会让连续命令反复握手） */
const IDLE_MS = 5 * 60 * 1000

/** 单条输出流的默认缓存上限（与本地 backend 的 MAX_CMD_CAPTURE 对齐） */
const MAX_CAPTURE = 4_000_000

/** TERM 之后多久补 KILL */
const KILL_GRACE_MS = 2_000

/**
 * 单条连接上同时打开的主命令通道上限。
 *
 * OpenSSH 默认 `MaxSessions 10`：同一连接上同时存在的 session 通道超过上限时，服务端会
 * 直接拒开新通道（ssh2 报 `(SSH) Channel open failure: open failed`）。打开 Git 面板会
 * 并发下发十几条只读 git 命令，所以这里在连接层排队，并给 KILL / 清理等辅助通道留余量。
 */
const MAX_CONCURRENT_CHANNELS = 6

/** 通道被服务端拒开（并发打满 / 资源紧张）时的重试次数与线性退避基数 */
const CHANNEL_OPEN_RETRIES = 3
const CHANNEL_RETRY_DELAY_MS = 120

/** 服务端拒绝开通道：重试即可，不能当成主机失联 */
function isChannelOpenFailure(err: unknown): boolean {
  return err instanceof Error && /Channel open failure/i.test(err.message)
}

interface PooledExec {
  hostId: string
  title: string
  client: Client
  dispose: () => void
  idleTimer?: NodeJS.Timeout
  active: number
  /** 已占用的主命令通道数（辅助通道不占名额） */
  channels: number
  /** 排队等通道名额的唤醒函数 */
  channelWaiters: Array<() => void>
  /** 连接已关闭 / 被回收：排队者直接失败，不再无限等名额 */
  closed: boolean
}

/** 后台任务取消回包前需要等远端进程组清理完成。timeoutMs: 0 表示不设执行超时。 */
export interface RemoteExecOptions extends WorkspaceExecOptions {
  waitForCleanup?: boolean
  /** 二进制 stdout 原样收集后编码；不经过文本解码 / ANSI 过滤，上限按原始字节算。 */
  stdoutEncoding?: 'base64'
}

class RemoteExecService {
  private conns = new Map<string, PooledExec>()
  /** 在建中的连接（并发命令只建一条，避免重复握手） */
  private opening = new Map<string, { controller: AbortController; promise: Promise<PooledExec> }>()

  private async acquire(hostId: string): Promise<PooledExec> {
    const existing = this.conns.get(hostId)
    if (existing) {
      this.touch(existing)
      return existing
    }
    const pending = this.opening.get(hostId)
    if (pending) return pending.promise

    const controller = new AbortController()
    const opening = { controller, promise: this.connect(hostId, controller.signal) }
    this.opening.set(hostId, opening)
    opening.promise = opening.promise.then((entry) => {
      // 即使底层未及时响应取消，也绝不能把旧配置的连接重新发布进池。
      if (controller.signal.aborted || this.opening.get(hostId) !== opening || entry.closed) {
        this.drop(entry)
        throw new Error('SSH 连接已失效，请重试')
      }
      this.conns.set(hostId, entry)
      this.touch(entry)
      return entry
    }).finally(() => {
      if (this.opening.get(hostId) === opening) this.opening.delete(hostId)
    })
    return opening.promise
  }

  private async connect(hostId: string, signal: AbortSignal): Promise<PooledExec> {
    const host = domain.resolveSshHost(hostId)
    const title = `${host.username}@${host.host}`
    const chain = await connectWithJumps(host, { signal })
    const entry: PooledExec = {
      hostId,
      title,
      client: chain.client,
      dispose: chain.dispose,
      active: 0,
      channels: 0,
      channelWaiters: [],
      closed: false
    }
    chain.client.on('error', () => this.drop(entry))
    chain.client.on('close', () => this.drop(entry))
    return entry
  }

  private touch(entry: PooledExec): void {
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    if (entry.closed || entry.active > 0) return
    entry.idleTimer = setTimeout(() => this.drop(entry), IDLE_MS)
    entry.idleTimer.unref?.()
  }

  /** 占一个通道名额；队列满时挂起等待，signal 中止 / 连接关闭则放弃排队 */
  private async acquireChannel(entry: PooledExec, signal?: AbortSignal): Promise<boolean> {
    while (entry.channels >= MAX_CONCURRENT_CHANNELS) {
      if (entry.closed || signal?.aborted) return false
      const woken = await new Promise<boolean>((resolve) => {
        const onAbort = (): void => {
          const index = entry.channelWaiters.indexOf(wake)
          if (index >= 0) entry.channelWaiters.splice(index, 1)
          resolve(false)
        }
        const wake = (): void => {
          signal?.removeEventListener('abort', onAbort)
          resolve(true)
        }
        entry.channelWaiters.push(wake)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
      if (!woken) return false
    }
    if (entry.closed || signal?.aborted) return false
    entry.channels++
    return true
  }

  private releaseChannel(entry: PooledExec): void {
    if (entry.channels > 0) entry.channels--
    entry.channelWaiters.shift()?.()
  }

  /** 辅助通道：终止 / 清理脚本的输出没人要，drain 掉即可 */
  private runAux(entry: PooledExec, command: string): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false
      let attempts = 0
      let retryTimer: NodeJS.Timeout | undefined
      const done = (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (retryTimer) clearTimeout(retryTimer)
        entry.client.removeListener('close', done)
        resolve()
      }
      const timer = setTimeout(done, 5_000)
      entry.client.once('close', done)
      const open = (): void => {
        if (settled) return
        try {
          entry.client.exec(command, (err, stream) => {
            if (err || !stream) {
              if (!settled && attempts < CHANNEL_OPEN_RETRIES && isChannelOpenFailure(err)) {
                attempts++
                retryTimer = setTimeout(open, CHANNEL_RETRY_DELAY_MS * attempts)
                return
              }
              done()
              return
            }
            stream.on('error', done)
            stream.on('close', done)
            stream.resume()
          })
        } catch {
          done()
        }
      }
      open()
    })
  }

  exec(hostId: string, command: string, opts: RemoteExecOptions = {}): Promise<WorkspaceExecResult> {
    const timeoutMs = opts.timeoutMs ?? 120_000
    const maxBytes = opts.maxBytes ?? MAX_CAPTURE

    return new Promise<WorkspaceExecResult>((resolve) => {
      let settled = false
      const removeAbortListener = (): void => opts.signal?.removeEventListener('abort', onAbort)
      const onAbort = (): void => {
        if (settled) return
        settled = true
        removeAbortListener()
        resolve({ stdout: '', stderr: '', exitCode: null, reason: 'aborted', truncated: false })
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      if (opts.signal?.aborted) {
        onAbort()
        return
      }

      void this.acquire(hostId)
        .then((entry) => {
          if (settled) return
          removeAbortListener()
          if (opts.signal?.aborted) {
            settled = true
            resolve({ stdout: '', stderr: '', exitCode: null, reason: 'aborted', truncated: false })
            return
          }
          this.start(entry, command, { timeoutMs, maxBytes }, opts, resolve)
        })
        .catch((err: unknown) => {
          if (settled) return
          settled = true
          removeAbortListener()
          resolve({
            stdout: '',
            stderr: '',
            exitCode: null,
            reason: 'error',
            error: err instanceof Error ? err.message : String(err),
            truncated: false
          })
        })
    })
  }

  private start(
    entry: PooledExec,
    command: string,
    limits: { timeoutMs: number; maxBytes: number },
    opts: RemoteExecOptions,
    resolve: (result: WorkspaceExecResult) => void
  ): void {
    if (opts.signal?.aborted) {
      resolve({ stdout: '', stderr: '', exitCode: null, reason: 'aborted', truncated: false })
      return
    }
    const pidId = randomUUID().replace(/-/g, '')
    entry.active++
    this.touch(entry)
    const script = buildExecScript(command, {
      pidId,
      ...(opts.cwd ? { cwd: opts.cwd } : {})
    })

    let settled = false
    let stdout = ''
    const stdoutBuffers: Buffer[] = []
    let stdoutBytes = 0
    let stderr = ''
    let truncated = false
    let exitCode: number | null = null
    let exitSeen = false
    let killTimer: NodeJS.Timeout | undefined
    let retryTimer: NodeJS.Timeout | undefined
    let openAttempts = 0
    /** 是否已经占了通道名额（排队中被取消时还没占，不能多减） */
    let slotHeld = false

    const decodeOut = createOutputDecoder()
    const decodeErr = createOutputDecoder()
    const stripOut = createAnsiStripper()
    const stripErr = createAnsiStripper()

    const finish = (reason: WorkspaceExecResult['reason'], error?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (retryTimer) clearTimeout(retryTimer)
      opts.signal?.removeEventListener('abort', onAbort)
      if (slotHeld) {
        slotHeld = false
        this.releaseChannel(entry)
      }
      if (opts.stdoutEncoding === 'base64') stdout = Buffer.concat(stdoutBuffers).toString('base64')
      else stdout += decodeOut.flush()
      stderr += decodeErr.flush()
      if (reason === 'error') {
        const commandPreview = command.length > 300 ? `${command.slice(0, 300)}…` : command
        appLog.error(
          'ssh',
          `远端命令执行失败（${entry.title}）`,
          `${error ?? '连接已断开'}\n命令：${commandPreview}`
        )
      }
      const release = (): void => {
        entry.active--
        this.touch(entry)
      }
      const result: WorkspaceExecResult = {
        stdout,
        stderr,
        exitCode,
        reason,
        ...(error ? { error } : {}),
        truncated
      }
      if (reason === 'timeout' || reason === 'aborted') {
        /**
         * 结果**立即**返回（与本地 abort 一致），但进程还没死透：2 秒后补 `KILL`，
         * 再删 pid 文件。顺序不能反 —— 先删 pid 文件的话 `KILL` 脚本读不到 pid，
         * 整棵进程树就留在远端了。
         */
        killTimer = setTimeout(() => {
          void this.runAux(entry, buildKillScript(pidId, 'KILL'))
            .then(() => this.runAux(entry, buildCleanupScript(pidId)))
            .finally(() => {
              release()
              if (opts.waitForCleanup) resolve(result)
            })
        }, KILL_GRACE_MS)
        if (!opts.waitForCleanup) killTimer.unref?.()
      } else {
        release()
        void this.runAux(entry, buildCleanupScript(pidId))
      }
      if (!opts.waitForCleanup || (reason !== 'timeout' && reason !== 'aborted')) resolve(result)
    }

    const terminate = (reason: 'timeout' | 'aborted'): void => {
      if (settled) return
      void this.runAux(entry, buildKillScript(pidId, 'TERM'))
      finish(reason)
    }

    const onAbort = (): void => terminate('aborted')
    const timer = limits.timeoutMs > 0 ? setTimeout(() => terminate('timeout'), limits.timeoutMs) : undefined
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    const append = (stream: 'stdout' | 'stderr', chunk: string): void => {
      if (!chunk) return
      if (stream === 'stdout') {
        stdout += chunk
        if (stdout.length > limits.maxBytes) {
          stdout = stdout.slice(-limits.maxBytes)
          truncated = true
        }
      } else {
        stderr += chunk
        if (stderr.length > limits.maxBytes) {
          stderr = stderr.slice(-limits.maxBytes)
          truncated = true
        }
      }
      opts.onOutput?.(stream, stream === 'stdout' ? stripOut(chunk) : stripErr(chunk))
    }

    const open = (): void => {
      if (settled) return
      try {
        entry.client.exec(script, (err, stream: ClientChannel | undefined) => {
          if (err || !stream) {
            // 并发打满时 OpenSSH 会按 MaxSessions 拒开新通道，稍等再试，别直接判连不上
            if (!settled && openAttempts < CHANNEL_OPEN_RETRIES && isChannelOpenFailure(err)) {
              openAttempts++
              retryTimer = setTimeout(open, CHANNEL_RETRY_DELAY_MS * openAttempts)
              return
            }
            finish('error', err?.message ?? '无法打开远端命令通道')
            return
          }
          stream.on('data', (data: Buffer) => {
            if (settled) return
            if (opts.stdoutEncoding !== 'base64') { append('stdout', decodeOut.decode(data)); return }
            const remaining = Math.max(0, limits.maxBytes - stdoutBytes)
            if (data.length > remaining) truncated = true
            if (remaining) stdoutBuffers.push(Buffer.from(data.subarray(0, remaining)))
            stdoutBytes += Math.min(data.length, remaining)
          })
          stream.stderr.on('data', (data: Buffer) => append('stderr', decodeErr.decode(data)))
          stream.on('exit', (code: number | null) => {
            exitSeen = true
            exitCode = typeof code === 'number' ? code : null
          })
          stream.on('error', (streamErr: Error) => {
            if (settled) return
            exitCode = null
            finish('error', streamErr.message)
          })
          stream.on('close', () => {
            if (settled) return
            // 没有 exit 事件就关了 = 链路先断（远端重启 / 网络抖动），不能当成「退出码 0」
            finish(exitSeen ? 'exit' : 'error', exitSeen ? undefined : '连接已断开')
          })
          if (opts.stdin !== undefined) stream.end(opts.stdin)
        })
      } catch (err) {
        finish('error', err instanceof Error ? err.message : String(err))
      }
    }

    void this.acquireChannel(entry, opts.signal).then((acquired) => {
      if (!acquired) {
        // 排队期间被取消 / 超时 / 连接关闭：前两者已由外层收场，连接关闭要给结果
        finish(opts.signal?.aborted ? 'aborted' : 'error', opts.signal?.aborted ? undefined : '连接已断开')
        return
      }
      if (settled) {
        this.releaseChannel(entry)
        return
      }
      slotHeld = true
      open()
    })
  }

  /** 主动关闭某台主机的执行连接（删除主机 / 收尾走它） */
  dispose(hostId: string): void {
    this.close(hostId)
  }

  disposeAll(): void {
    for (const hostId of new Set([...this.conns.keys(), ...this.opening.keys()])) this.close(hostId)
  }

  private close(hostId: string): void {
    const pending = this.opening.get(hostId)
    this.opening.delete(hostId)
    pending?.controller.abort()
    const entry = this.conns.get(hostId)
    if (entry) this.drop(entry)
  }

  private drop(entry: PooledExec): void {
    if (entry.closed) return
    // 旧链迟到的 close/error 只能回收自己，不能把同 hostId 的新链也摘掉。
    if (this.conns.get(entry.hostId) === entry) this.conns.delete(entry.hostId)
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    this.abortWaiters(entry)
    try {
      entry.dispose()
    } catch {
      // 忽略
    }
  }

  /** 连接没了：叫醒所有等通道名额的排队者，让它们立刻以「连接已断开」收场 */
  private abortWaiters(entry: PooledExec): void {
    entry.closed = true
    for (const wake of entry.channelWaiters.splice(0)) wake()
  }
}

export const remoteExecService = new RemoteExecService()
