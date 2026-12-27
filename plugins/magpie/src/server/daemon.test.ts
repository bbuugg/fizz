/** 防回归：启停必须等真实进程事件；旧进程不能污染新进程，密钥与宿主环境不得泄漏。 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MagpieDaemon } from './daemon'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
const key = 'valid-web-key-123456'
const options = { binary: '/bin/magpie', port: 3425, webPort: 3430, webUi: true, webKey: key }
function child(pid = 101) {
  const proc = Object.assign(new EventEmitter(), {
    pid, exitCode: null as number | null, signalCode: null as string | null, killed: false,
    stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(() => true)
  })
  return proc
}
let proc: ReturnType<typeof child>
beforeEach(() => {
  proc = child()
  vi.mocked(spawn).mockReset().mockImplementation(() => {
    queueMicrotask(() => proc.emit('spawn'))
    return proc as unknown as ChildProcess
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })
const make = (log = vi.fn()) => new MagpieDaemon(k => k, log)

describe('MagpieDaemon', () => {
  it('拒绝冲突端口，不创建进程', async () => {
    await expect(Promise.resolve().then(() => make().start({ ...options, webPort: 3425 }))).rejects.toThrow()
    expect(spawn).not.toHaveBeenCalled()
  })
  it('拒绝非法 key 而不是静默回退随机 key', async () => {
    await expect(Promise.resolve().then(() => make().start({ ...options, webKey: 'bad key with spaces' }))).rejects.toThrow()
    expect(spawn).not.toHaveBeenCalled()
  })
  it('开启 Web 时必须明确配置可用于登录的固定 key', async () => {
    await expect(Promise.resolve().then(() => make().start({ ...options, webKey: '' }))).rejects.toThrow()
    expect(spawn).not.toHaveBeenCalled()
  })
  it('只从插件设置传递 Magpie 参数，不继承宿主的 Web key 或登录模式', async () => {
    vi.stubEnv('MAGPIE_WEB_KEY', 'inherited-secret-123456')
    vi.stubEnv('MAGPIE_WEB_RUNKEY', 'other-run-key')
    vi.stubEnv('MAGPIE_WEB_SIGN_IN', 'lazycat')
    vi.stubEnv('MAGPIE_ADDR', '0.0.0.0:9999')
    await make().start({ ...options, webUi: false })
    const [, args, opts] = vi.mocked(spawn).mock.calls[0]!
    expect(args).toEqual(['serve'])
    expect(opts?.env?.MAGPIE_ADDR).toBe('127.0.0.1:3425')
    expect(opts?.env).not.toHaveProperty('MAGPIE_WEB_KEY')
    expect(opts?.env).not.toHaveProperty('MAGPIE_WEB_RUNKEY')
    expect(opts?.env).not.toHaveProperty('MAGPIE_WEB_SIGN_IN')
  })
  it('spawn 异步失败会拒绝而非假报启动成功', async () => {
    vi.mocked(spawn).mockImplementation(() => {
      queueMicrotask(() => proc.emit('error', new Error('ENOENT')))
      return proc as unknown as ChildProcess
    })
    const daemon = make()
    await expect(daemon.start(options)).rejects.toThrow('ENOENT')
    expect(daemon.running).toBe(false)
    expect(daemon.lastMessage).toContain('ENOENT')
  })
  it('stdout 分片重组后再脱敏，日志不含固定 key 或自动登录链接 key', async () => {
    const log = vi.fn()
    await make(log).start(options)
    proc.stdout.write(`login http://127.0.0.1:3430/?k=${key.slice(0, 7)}`)
    proc.stdout.write(`${key.slice(7)}\nhttp://localhost:3430/?k=random-generated-key\n`)
    const lines = JSON.stringify(log.mock.calls)
    expect(lines).not.toContain(key)
    expect(lines).not.toContain('random-generated-key')
    expect(lines).toContain('[REDACTED]')
  })
  it('发送 SIGTERM 不代表退出，stop 与重复 stop 都要等 exit', async () => {
    const daemon = make()
    await daemon.start(options)
    let stopped = false
    const first = daemon.stop().then(() => { stopped = true })
    const second = daemon.stop()
    await Promise.resolve()
    expect(stopped).toBe(false)
    expect(daemon.running).toBe(true)
    proc.signalCode = 'SIGTERM'
    proc.emit('exit', null, 'SIGTERM')
    await Promise.all([first, second])
    expect(daemon.running).toBe(false)
    expect(proc.kill).toHaveBeenCalledTimes(1)
    expect(daemon.lastMessage).toBeNull()
  })
  it('Windows taskkill 异步失败要被捕获，且等待被托管进程退出', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const killer = child(202)
    const daemon = make()
    await daemon.start(options)
    vi.mocked(spawn).mockImplementationOnce(() => {
      queueMicrotask(() => killer.emit('error', new Error('taskkill unavailable')))
      return killer as unknown as ChildProcess
    })
    const stopping = daemon.stop()
    await Promise.resolve(); await Promise.resolve()
    expect(proc.kill).toHaveBeenCalled()
    proc.emit('exit', 0, null)
    await stopping
    expect(daemon.running).toBe(false)
  })
  it('无效小数端口不能被悄悄取整', async () => {
    await expect(make().start({ ...options, port: 3425.9 })).rejects.toThrow()
    expect(spawn).not.toHaveBeenCalled()
  })
  it('Web 模式用分离端口，并原样传递固定密钥', async () => {
    await make().start(options)
    expect(spawn).toHaveBeenCalledWith('/bin/magpie', ['serve', '--web=127.0.0.1:3430'], expect.objectContaining({
      env: expect.objectContaining({ MAGPIE_ADDR: '127.0.0.1:3425', MAGPIE_WEB_KEY: key })
    }))
  })
  it('停止中发起 start 必须等旧进程退出，不能提前占用端口', async () => {
    const daemon = make()
    await daemon.start(options)
    const previous = proc
    const stopping = daemon.stop()
    await Promise.resolve()
    const starting = daemon.start(options)
    expect(spawn).toHaveBeenCalledTimes(1)
    proc = child(303)
    previous.emit('exit', 0, null)
    await Promise.all([stopping, starting])
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(daemon.pid).toBe(303)
    previous.emit('error', new Error('late old error'))
    expect(daemon.lastMessage).toBeNull()
  })
  it('强杀信号发出后仍等待 exit，不能在计时器到期时假报停止', async () => {
    vi.useFakeTimers()
    // queueMicrotask 在 fake timers 中需要显式推进，spawn 事件改由测试发出。
    vi.mocked(spawn).mockReturnValue(proc as unknown as ChildProcess)
    const daemon = make()
    const starting = daemon.start(options)
    proc.emit('spawn'); await starting
    let stopped = false
    const stopping = daemon.stop().then(() => { stopped = true })
    await vi.advanceTimersByTimeAsync(1001)
    expect(proc.kill).toHaveBeenCalledWith('SIGKILL')
    expect(stopped).toBe(false)
    proc.emit('exit', null, 'SIGKILL')
    await stopping
    expect(stopped).toBe(true)
  })

  it('意外退出主动通知宿主撤销模型，不依赖面板轮询', async () => {
    const onExit = vi.fn()
    const daemon = new MagpieDaemon(k => k, vi.fn(), onExit)
    await daemon.start(options)
    const signal = daemon.exitSignal!
    proc.emit('exit', 1, null)
    expect(signal.aborted).toBe(true)
    expect(onExit).toHaveBeenCalledOnce()
    expect(daemon.running).toBe(false)
    expect(daemon.lastMessage).toBeTruthy()
  })

})
