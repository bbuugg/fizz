/**
 * 远端命令执行服务（mock ssh2，不连真实主机）。
 *
 * 防的回归：流式输出 / 退出码 / 断线判定 / 截断语义与本地执行不一致；超时与中止
 * 之后进程树收不干净（TERM 后没有 KILL，或 pid 文件被提前删掉）。
 */
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { connectMock, resolveHostMock } = vi.hoisted(() => ({
  connectMock: vi.fn(),
  resolveHostMock: vi.fn()
}))

vi.mock('./connect', () => ({ connectWithJumps: connectMock }))
vi.mock('../state', () => ({ domain: { resolveSshHost: resolveHostMock } }))

import { remoteExecService } from './exec'

interface Behavior {
  stdout?: string | Buffer
  stderr?: string
  exitCode?: number | null
  closeWithoutExit?: boolean
  hang?: boolean
  error?: Error
}

class FakeStream extends EventEmitter {
  stderr = new EventEmitter()
  resume = vi.fn()
}

class FakeClient extends EventEmitter {
  private calls = 0
  exec = vi.fn(
    (_script: string, cb: (err: Error | undefined, stream: FakeStream | undefined) => void) => {
      this.calls += 1
      if (this.behavior.error) {
        cb(this.behavior.error, undefined)
        return
      }
      const stream = new FakeStream()
      cb(undefined, stream)
      // 主命令可以「一直不结束」；辅助通道（TERM / KILL / 清理）必须能正常收场
      const isMain = this.calls === 1
      if (isMain && this.behavior.hang) return
      queueMicrotask(() => {
        if (isMain && this.behavior.stdout) stream.emit('data', Buffer.from(this.behavior.stdout))
        if (isMain && this.behavior.stderr) {
          stream.stderr.emit('data', Buffer.from(this.behavior.stderr))
        }
        if (isMain && this.behavior.closeWithoutExit) {
          stream.emit('close')
          return
        }
        if (isMain) stream.emit('exit', this.behavior.exitCode ?? 0)
        stream.emit('close')
      })
    }
  )
  dispose = vi.fn()

  constructor(readonly behavior: Behavior) {
    super()
  }
}

function install(client: FakeClient): void {
  connectMock.mockResolvedValue({ client, dispose: client.dispose })
}

beforeEach(() => {
  vi.resetAllMocks()
  resolveHostMock.mockReturnValue({ username: 'u', host: 'example.com' })
})

afterEach(() => {
  remoteExecService.disposeAll()
  vi.useRealTimers()
})

describe('exec', () => {
  it('二进制 stdout 不经 UTF-8 解码，base64 往返字节一致', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0, 0xff, 0xfe, 0x80])
    install(new FakeClient({ stdout: bytes }))
    const result = await remoteExecService.exec('binary-host', 'git cat-file', { stdoutEncoding: 'base64' })
    expect(Buffer.from(result.stdout, 'base64')).toEqual(bytes)
    expect(result.truncated).toBe(false)
  })
  it('二进制上限按原始字节截断并显式报告，不保留可误用的尾巴', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0, 0xff, 0xfe, 0x80])
    install(new FakeClient({ stdout: bytes }))
    const result = await remoteExecService.exec('binary-limit-host', 'git cat-file', { stdoutEncoding: 'base64', maxBytes: 3 })
    expect(Buffer.from(result.stdout, 'base64')).toEqual(bytes.subarray(0, 3))
    expect(result.truncated).toBe(true)
  })
  it('已经中止的 signal 立即返回，不建连接', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    const result = await remoteExecService.exec('h-aborted', 'ls', { signal: ctrl.signal })
    expect(result).toMatchObject({ reason: 'aborted', stdout: '', exitCode: null })
    expect(connectMock).not.toHaveBeenCalled()
  })

  it('SSH 建连期间取消时不启动远端命令', async () => {
    let finishConnect!: (entry: { client: FakeClient; dispose: () => void }) => void
    connectMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finishConnect = resolve
      })
    )
    const client = new FakeClient({ stdout: 'must not execute' })
    const controller = new AbortController()

    const pending = remoteExecService.exec('h-connect-abort', 'rm -rf important', {
      signal: controller.signal
    })
    await vi.waitFor(() => expect(connectMock).toHaveBeenCalled())
    controller.abort()
    await expect(pending).resolves.toMatchObject({ reason: 'aborted' })
    finishConnect({ client, dispose: client.dispose })
    await Promise.resolve()
    await Promise.resolve()
    expect(client.exec).not.toHaveBeenCalled()
  })

  it.each(['dispose', 'disposeAll'] as const)('建连期间 %s：旧连接不能回填、旧 finally 不能删除新建连', async (method) => {
    let complete!: (chain: { client: FakeClient; dispose: () => void }) => void
    let oldSignal: AbortSignal | undefined
    connectMock.mockImplementationOnce((_host, opts) => {
      oldSignal = opts?.signal
      return new Promise((resolve) => { complete = resolve })
    })
    const old = new FakeClient({ stdout: 'old' })
    const pending = remoteExecService.exec('changing', 'do-not-run')
    remoteExecService[method]('changing')
    const fresh = new FakeClient({ stdout: 'new' })
    install(fresh)
    complete({ client: old, dispose: old.dispose })
    await expect(pending).resolves.toMatchObject({ reason: 'error' })
    expect(oldSignal?.aborted).toBe(true)
    expect(old.dispose).toHaveBeenCalledTimes(1)
    expect(old.exec).not.toHaveBeenCalled()
    await expect(remoteExecService.exec('changing', 'run')).resolves.toMatchObject({ stdout: 'new' })
    old.emit('close')
    await remoteExecService.exec('changing', 'run-again')
    expect(fresh.dispose).not.toHaveBeenCalled()
    expect(connectMock).toHaveBeenCalledTimes(2)
  })

  it('收集 stdout / stderr 与退出码，命令经 pid 文件包装', async () => {
    const client = new FakeClient({ stdout: 'out\n', stderr: 'err\n', exitCode: 3 })
    install(client)
    const result = await remoteExecService.exec('h-ok', 'npm test', { timeoutMs: 1000 })
    expect(result).toMatchObject({
      stdout: 'out\n',
      stderr: 'err\n',
      exitCode: 3,
      reason: 'exit',
      truncated: false
    })
    expect(client.exec.mock.calls[0][0]).toContain('npm test')
    expect(client.exec.mock.calls[0][0]).toContain('setsid sh -c')
    expect(client.exec.mock.calls[0][0]).toContain('fizz-exec-')
    expect(client.exec.mock.calls[0][0]).toContain('$HOME/.fizz/tmp')
  })

  it('没有 exit 事件就关闭 = 链路断开，不当成退出码 0', async () => {
    const client = new FakeClient({ closeWithoutExit: true })
    install(client)
    const result = await remoteExecService.exec('h-drop', 'ls', { timeoutMs: 1000 })
    expect(result.reason).toBe('error')
    expect(result.error).toBe('连接已断开')
  })

  it('打开通道失败时把原因带回来', async () => {
    const client = new FakeClient({ error: new Error('boom') })
    install(client)
    const result = await remoteExecService.exec('h-err', 'ls', { timeoutMs: 1000 })
    expect(result).toMatchObject({ reason: 'error', error: 'boom' })
  })

  it('超过 maxBytes 保留最后一段并标记 truncated', async () => {
    // 解码器按行吐出：给带换行的输出，才会在流里被裁剪
    const client = new FakeClient({ stdout: 'aaaa\nbbbb\ncccc\n', exitCode: 0 })
    install(client)
    const result = await remoteExecService.exec('h-trunc', 'ls', {
      timeoutMs: 1000,
      maxBytes: 5
    })
    expect(result.stdout).toBe('cccc\n')
    expect(result.truncated).toBe(true)
  })

  it('超时先 TERM，2 秒后补 KILL 再清 pid 文件', async () => {
    vi.useFakeTimers()
    const client = new FakeClient({ hang: true })
    install(client)
    const pending = remoteExecService.exec('h-timeout', 'sleep 999', { timeoutMs: 1000 })
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toMatchObject({ reason: 'timeout' })

    const commands = () => client.exec.mock.calls.map((call) => String(call[0]))
    expect(commands().some((cmd) => cmd.includes('kill -TERM'))).toBe(true)
    expect(commands().some((cmd) => cmd.includes('kill -KILL'))).toBe(false)

    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(0)
    expect(commands().some((cmd) => cmd.includes('kill -KILL'))).toBe(true)
    expect(commands().some((cmd) => cmd.includes('rm -f'))).toBe(true)
  })

  it('运行中中止：立即返回 aborted，并发出 TERM', async () => {
    vi.useFakeTimers()
    const client = new FakeClient({ hang: true })
    install(client)
    const ctrl = new AbortController()
    const pending = remoteExecService.exec('h-abort', 'sleep 999', {
      timeoutMs: 60_000,
      signal: ctrl.signal
    })
    await vi.advanceTimersByTimeAsync(0)
    ctrl.abort()
    await expect(pending).resolves.toMatchObject({ reason: 'aborted' })
    expect(client.exec.mock.calls.some((call) => String(call[0]).includes('kill -TERM'))).toBe(true)
  })

  it('后台任务取消必须等 KILL 和 pid 清理完成才回包', async () => {
    vi.useFakeTimers()
    const client = new FakeClient({ hang: true })
    install(client)
    const ctrl = new AbortController()
    let finished = false
    const pending = remoteExecService.exec('h-cleanup', 'sleep 999', {
      timeoutMs: 0, signal: ctrl.signal, waitForCleanup: true
    }).then((value) => { finished = true; return value })
    await vi.advanceTimersByTimeAsync(0)
    ctrl.abort()
    await vi.advanceTimersByTimeAsync(1999)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toMatchObject({ reason: 'aborted' })
    const scripts = client.exec.mock.calls.map((call) => call[0])
    expect(scripts.some((script) => script.includes('kill -KILL'))).toBe(true)
    expect(scripts.at(-1)).toContain('rm -f')
  })

  it('长时间活跃的后台命令没有执行超时，也不被空闲连接回收', async () => {
    vi.useFakeTimers()
    const client = new FakeClient({ hang: true })
    install(client)
    const ctrl = new AbortController()
    const pending = remoteExecService.exec('h-long', 'build', { timeoutMs: 0, signal: ctrl.signal, waitForCleanup: true })
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(client.dispose).not.toHaveBeenCalled()
    ctrl.abort()
    await vi.advanceTimersByTimeAsync(2000)
    await expect(pending).resolves.toMatchObject({ reason: 'aborted' })
  })

  /**
   * 防的回归：打开 Git 面板会并发下发十几条只读 git 命令，同一条 SSH 连接上同时存在的
   * 通道超过 OpenSSH 默认 MaxSessions(10) 时，服务端会拒开新通道并报
   * `(SSH) Channel open failure: open failed`，界面上就是「连不上远端主机」。
   */
  it('并发命令超过连接通道上限时排队，不把通道打满到服务端拒绝', async () => {
    class GatedClient extends EventEmitter {
      openMain = 0
      maxMain = 0
      mainStreams: FakeStream[] = []
      exec = vi.fn((script: string, cb: (err: Error | undefined, stream: FakeStream | undefined) => void) => {
        const stream = new FakeStream()
        if (script.includes('hold-main')) {
          this.openMain += 1
          this.maxMain = Math.max(this.maxMain, this.openMain)
          this.mainStreams.push(stream)
          cb(undefined, stream)
          return
        }
        // 清理等辅助通道立即收场
        cb(undefined, stream)
        queueMicrotask(() => stream.emit('close'))
      })
      dispose = vi.fn()
    }
    const client = new GatedClient()
    install(client as unknown as FakeClient)

    const pending = Array.from({ length: 8 }, (_, index) =>
      remoteExecService.exec('h-queue', `hold-main ${index}`, { timeoutMs: 10_000 })
    )
    await vi.waitFor(() => expect(client.openMain).toBe(6))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(client.openMain).toBe(6)
    expect(client.maxMain).toBe(6)

    let done = false
    void Promise.all(pending).then(() => { done = true })
    while (!done) {
      const stream = client.mainStreams.shift()
      if (stream) {
        client.openMain -= 1
        stream.emit('exit', 0)
        stream.emit('close')
      }
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    const results = await Promise.all(pending)
    expect(results.every((item) => item.reason === 'exit' && item.exitCode === 0)).toBe(true)
    expect(client.maxMain).toBe(6)
  })

  it('通道被服务端拒开时自动重试，而不是直接判主机失联', async () => {
    class FlakyClient extends EventEmitter {
      mainAttempts = 0
      exec = vi.fn((script: string, cb: (err: Error | undefined, stream: FakeStream | undefined) => void) => {
        if (script.includes('echo ok')) {
          this.mainAttempts += 1
          if (this.mainAttempts === 1) {
            cb(new Error('(SSH) Channel open failure: open failed'), undefined)
            return
          }
        }
        const stream = new FakeStream()
        cb(undefined, stream)
        queueMicrotask(() => {
          if (script.includes('echo ok')) stream.emit('data', Buffer.from('ok\n'))
          stream.emit('exit', 0)
          stream.emit('close')
        })
      })
      dispose = vi.fn()
    }
    const client = new FlakyClient()
    install(client as unknown as FakeClient)

    const result = await remoteExecService.exec('h-retry', 'echo ok', { timeoutMs: 1000 })
    expect(result).toMatchObject({ reason: 'exit', stdout: 'ok\n', exitCode: 0 })
    expect(client.mainAttempts).toBe(2)
  })

  it('排队等通道时被取消，立刻返回 aborted 且不再开通道', async () => {
    class GatedClient extends EventEmitter {
      openMain = 0
      mainStreams: FakeStream[] = []
      exec = vi.fn((script: string, cb: (err: Error | undefined, stream: FakeStream | undefined) => void) => {
        const stream = new FakeStream()
        cb(undefined, stream)
        if (script.includes('hold-main')) {
          this.openMain += 1
          this.mainStreams.push(stream)
          return
        }
        queueMicrotask(() => stream.emit('close'))
      })
      dispose = vi.fn()
    }
    const client = new GatedClient()
    install(client as unknown as FakeClient)

    const hold = Array.from({ length: 6 }, (_, index) =>
      remoteExecService.exec('h-queue-abort', `hold-main ${index}`, { timeoutMs: 10_000 })
    )
    await vi.waitFor(() => expect(client.openMain).toBe(6))
    const ctrl = new AbortController()
    const queued = remoteExecService.exec('h-queue-abort', 'echo never', {
      timeoutMs: 10_000,
      signal: ctrl.signal
    })
    ctrl.abort()
    await expect(queued).resolves.toMatchObject({ reason: 'aborted' })

    for (const stream of client.mainStreams) {
      stream.emit('exit', 0)
      stream.emit('close')
    }
    await Promise.all(hold)
    expect(client.exec.mock.calls.some((call) => String(call[0]).includes('echo never'))).toBe(false)
  })
})
