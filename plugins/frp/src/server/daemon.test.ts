/** 进程生命周期与日志分片测试；不启动真实 FRP，也不查杀外部进程。 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const f = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: f.spawn }))
import { FrpDaemon } from './daemon'
import { redact } from './config'
function processStub() {
  return Object.assign(new EventEmitter(), { pid: 42, stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(() => true) })
}
beforeEach(() => vi.resetAllMocks())
describe('FRP process lifecycle', () => {
  it('does not claim the process is stopped before close', async () => {
    const child = processStub()
    f.spawn.mockImplementation(() => { queueMicrotask(() => child.emit('spawn')); return child })
    const daemon = new FrpDaemon(vi.fn(), text => text)
    await daemon.start('/bin/frpc', '/config/frpc.json')
    expect(daemon.pid).toBe(42)
    const stopping = daemon.stop()
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
    expect(daemon.running).toBe(true)
    child.emit('close', 0, null)
    await stopping
    expect(daemon.running).toBe(false)
    expect(daemon.lastError).toBeNull()
  })
  it('preserves UTF-8 and redacts a token split across output chunks', async () => {
    const child = processStub()
    f.spawn.mockImplementation(() => { queueMicrotask(() => child.emit('spawn')); return child })
    const lines: Array<{ level: string; text: string }> = []
    const daemon = new FrpDaemon(
      (level, text) => lines.push({ level, text: redact(text, 'secret-token') }),
      text => redact(text, 'secret-token')
    )
    await daemon.start('/bin/frpc', '/config/frpc.json')
    const bytes = Buffer.from('中文 secret-token\n')
    child.stdout.write(bytes.subarray(0, 2))
    child.stdout.write(bytes.subarray(2, 10))
    child.stdout.write(bytes.subarray(10))
    expect(lines.at(-1)).toEqual({ level: 'info', text: '中文 [REDACTED]' })
    child.emit('close', 1, null)
    expect(daemon.lastError).toContain('code=1')
    expect(lines.at(-1)).toEqual({ level: 'warn', text: 'FRP 退出（code=1, signal=null）' })
    expect(daemon.running).toBe(false)
  })
  it('keeps the other child alive when one role exits and stops only the owned child', async () => {
    const client = processStub()
    const server = processStub()
    server.pid = 43
    f.spawn.mockImplementationOnce(() => { queueMicrotask(() => client.emit('spawn')); return client })
      .mockImplementationOnce(() => { queueMicrotask(() => server.emit('spawn')); return server })
    const frpc = new FrpDaemon(vi.fn(), text => text)
    const frps = new FrpDaemon(vi.fn(), text => text)
    await Promise.all([frpc.start('/bin/frpc', '/config/frpc.json'), frps.start('/bin/frps', '/config/frps.json')])
    expect(frpc.pid).toBe(42)
    expect(frps.pid).toBe(43)
    client.emit('close', 1, null)
    expect(frpc.running).toBe(false)
    expect(frpc.lastError).toContain('code=1')
    expect(frps.running).toBe(true)
    expect(frps.lastError).toBeNull()
    await frpc.stop()
    expect(server.kill).not.toHaveBeenCalled()
    const stopping = frps.stop()
    expect(server.kill).toHaveBeenCalledWith('SIGTERM')
    expect(client.kill).not.toHaveBeenCalled()
    server.emit('close', 0, null)
    await stopping
  })
  it('records spawn errors and releases the process after close', async () => {
    const child = processStub()
    f.spawn.mockImplementation(() => { queueMicrotask(() => { child.emit('error', new Error('ENOENT')); child.emit('close', -2, null) }); return child })
    const log = vi.fn()
    const daemon = new FrpDaemon(log, text => text)
    await expect(daemon.start('/missing/frpc', '/config/frpc.json')).rejects.toThrow('ENOENT')
    expect(daemon.lastError).toBe('ENOENT')
    expect(log).toHaveBeenCalledWith('warn', 'ENOENT')
    expect(daemon.running).toBe(false)
  })
})
