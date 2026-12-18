/** 断线不能重开 shell 或重放按键，旁观端在接管前不能改变 PTY。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectTerminal } from './persistent-terminal'
import type { WorkbenchSocket } from './host'

function setup() {
  const send = vi.fn()
  let receive: (data: string | ArrayBufferLike, binary: boolean) => void
  let disconnect: () => void
  const open = vi.fn((_path: string): WorkbenchSocket => ({
    send, close: vi.fn(),
    onMessage(cb) { receive = cb; return () => {} },
    onClose(cb) { disconnect = cb; return () => {} }
  }))
  const process = connectTerminal({
    terminalId: 'term-test', conversationId: 'c', workspaceId: 'w', cwd: '/', cols: 80, rows: 24,
    onSnapshot: vi.fn(), onControl: vi.fn()
  }, open)
  return { process, send, open, drop: () => disconnect(), frame: (msg: object) => receive(JSON.stringify(msg), false) }
}

describe('会话终端重连', () => {
  afterEach(() => { vi.useRealTimers() })
  it('补发首次快捷命令，断线后只接入旧 ID，收到明确退出后停止重试', () => {
    vi.useFakeTimers()
    const t = setup()
    t.process.write('run\r')
    t.frame({ type: 'snapshot', screen: '', cols: 80, rows: 24 })
    t.frame({ type: 'control', writable: true, clients: 1 })
    t.drop()
    t.process.write('lost\r')
    vi.advanceTimersByTime(500)
    expect(t.open.mock.calls[1][0]).toContain('terminalId=term-test')
    expect(t.open.mock.calls[1][0]).toContain('resume=1')
    t.frame({ type: 'control', writable: true, clients: 1 })
    expect(t.send.mock.calls.map(([s]) => JSON.parse(s)).filter(m => m.type === 'input')).toEqual([{ type: 'input', data: 'run\r' }])
    t.frame({ type: 'exit', exitCode: 0 })
    t.drop()
    vi.advanceTimersByTime(60_000)
    expect(t.open).toHaveBeenCalledTimes(2)
  })
  it('旁观端只发接管请求，接管后补最新尺寸，解绑不结束进程', () => {
    vi.useFakeTimers()
    const t = setup()
    t.frame({ type: 'snapshot', screen: '', cols: 80, rows: 24 })
    t.frame({ type: 'control', writable: false, clients: 2 })
    t.process.write('a')
    t.process.stop?.()
    t.process.terminate?.()
    t.process.resize(90, 30)
    t.process.takeover?.()
    t.frame({ type: 'control', writable: true, clients: 2 })
    t.process.terminate?.()
    const exited = vi.fn()
    t.process.onExit(exited)
    t.frame({ type: 'exit', exitCode: -1 })
    expect(exited).toHaveBeenCalledOnce()
    t.process.detach?.()
    expect(t.send.mock.calls.map(([s]) => JSON.parse(s))).toEqual([{ type: 'takeover' }, { type: 'resize', cols: 90, rows: 30 }, { type: 'kill' }])
  })
})
