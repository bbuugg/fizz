/** 断线不能重开 shell 或重放按键，旁观端在接管前不能改变 PTY。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectTerminal } from './persistent-terminal'
import type { WorkbenchSocket } from './host'

function setup(sshHostId?: string, startup: { autoCommand?: string; args?: string[]; resume?: boolean } = {}) {
  const send = vi.fn()
  let receive: (data: string | ArrayBufferLike, binary: boolean) => void
  let disconnect: () => void
  const open = vi.fn((_path: string): WorkbenchSocket => ({
    send, close: vi.fn(),
    onMessage(cb) { receive = cb; return () => {} },
    onClose(cb) { disconnect = cb; return () => {} }
  }))
  const onGrid = vi.fn()
  const onInputOverflow = vi.fn()
  const process = connectTerminal({
    terminalId: 'term-test', conversationId: 'c', workspaceId: 'w', cwd: '/', cols: 80, rows: 24,
    ...startup, sshHostId, onGrid, onInputOverflow, onSnapshot: vi.fn(), onControl: vi.fn()
  }, open)
  return { process, send, open, onGrid, onInputOverflow, drop: () => disconnect(), frame: (msg: object) => receive(JSON.stringify(msg), false) }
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
  it('SSH 控制权不等于就绪，首连按键等 ready，断线前的按键不重播', () => {
    vi.useFakeTimers()
    const t = setup('h')
    const inputs = () => t.send.mock.calls.map(([s]) => JSON.parse(s)).filter(m => m.type === 'input')
    t.process.write('a')
    t.frame({ type: 'snapshot', screen: '', cols: 80, rows: 24 })
    t.frame({ type: 'control', writable: true, clients: 1 })
    t.process.write('b')
    expect(inputs()).toEqual([])
    t.frame({ type: 'progress', stage: 'ready' })
    expect(inputs().map(m => m.data)).toEqual(['a', 'b'])
    t.drop()
    vi.advanceTimersByTime(500)
    t.frame({ type: 'control', writable: true, clients: 1 })
    t.process.write('lost')
    t.frame({ type: 'progress', stage: 'ready' })
    expect(inputs()).toHaveLength(2)
    t.process.detach?.()
  })

  it.each([undefined, 'h'])('新建终端快照到控制确认之间的输入按序保留（SSH=%s）', (sshHostId) => {
    vi.useFakeTimers()
    const t = setup(sshHostId)
    t.process.write('before')
    t.frame({ type: 'snapshot', screen: '', cols: 80, rows: 24 })
    t.process.write('between')
    t.frame({ type: 'control', writable: true, clients: 1 })
    t.frame({ type: 'progress', stage: 'ready' })
    expect(t.send.mock.calls.map(([s]) => JSON.parse(s)).filter(m => m.type === 'input').map(m => m.data))
      .toEqual(['before', 'between'])
    t.process.detach?.()
  })

  it('恢复连接在控制确认前不缓存按键，首次旁观连接也丢弃候选输入', () => {
    vi.useFakeTimers()
    for (const resume of [true, false]) {
      const t = setup(undefined, { resume })
      t.frame({ type: 'snapshot', screen: '', cols: 80, rows: 24 })
      t.process.write('discard')
      if (!resume) t.frame({ type: 'control', writable: false, clients: 2 })
      t.frame({ type: 'control', writable: true, clients: 1 })
      expect(t.send.mock.calls.map(([s]) => JSON.parse(s)).filter(m => m.type === 'input')).toEqual([])
      t.process.detach?.()
    }
  })

  it('本机自动命令和启动参数只随新建请求发送，断线重试和刷新恢复都不携带', () => {
    vi.useFakeTimers()
    const startup = { autoCommand: 'echo start', args: ['-l'] }
    const t = setup(undefined, startup)
    const params = (path: string) => new URL(path, 'https://example.test').searchParams
    const first = params(t.open.mock.calls[0][0])
    expect(first.get('auto')).toBe(startup.autoCommand)
    expect(first.get('args')).toBe(JSON.stringify(startup.args))
    t.drop()
    vi.advanceTimersByTime(500)
    const restored = setup(undefined, { ...startup, resume: true })
    for (const path of [t.open.mock.calls[1][0], restored.open.mock.calls[0][0]]) {
      const query = params(path)
      expect(query.get('resume')).toBe('1')
      expect(query.has('auto')).toBe(false)
      expect(query.has('args')).toBe(false)
    }
    t.process.detach?.()
    restored.process.detach?.()
  })

  it('SSH 就绪前失去控制权，重新接管也不能补发旧输入', () => {
    vi.useFakeTimers()
    const t = setup('h')
    t.frame({ type: 'control', writable: true, clients: 2 })
    t.process.write('old\r')
    t.frame({ type: 'control', writable: false, clients: 2 })
    t.process.write('readonly\r')
    t.frame({ type: 'progress', stage: 'ready' })
    t.frame({ type: 'control', writable: true, clients: 2 })
    t.process.write('new\r')
    expect(t.send.mock.calls.map(([s]) => JSON.parse(s)).filter(m => m.type === 'input'))
      .toEqual([{ type: 'input', data: 'new\r' }])
    t.process.detach?.()
  })

  it('首次快照前掉线也不能重新创建进程或重放输入', () => {
    vi.useFakeTimers()
    const t = setup('h')
    t.process.write('before')
    t.drop()
    vi.advanceTimersByTime(500)
    expect(t.open.mock.calls[1][0]).toContain('resume=1')
    t.frame({ type: 'control', writable: true, clients: 1 })
    t.frame({ type: 'progress', stage: 'ready' })
    expect(t.send.mock.calls.map(([s]) => JSON.parse(s).type)).toEqual(['resize'])
    t.process.detach?.()
  })

  it('SSH 输入溢出后不发送剩余粘贴片段，就绪后允许重新输入', () => {
    vi.useFakeTimers()
    const t = setup('h')
    t.frame({ type: 'control', writable: true, clients: 1 })
    t.process.write('a'.repeat(65536))
    t.process.write('b')
    t.process.write('tail\r')
    expect(t.onInputOverflow).toHaveBeenCalledOnce()
    t.frame({ type: 'progress', stage: 'ready' })
    t.process.write('ok')
    expect(t.send.mock.calls.map(([s]) => JSON.parse(s)).filter(m => m.type === 'input')).toEqual([{ type: 'input', data: 'ok' }])
    t.process.detach?.()
  })

  it('旁观端只发接管请求，接管后补最新尺寸，解绑不结束进程', () => {
    vi.useFakeTimers()
    const t = setup()
    t.frame({ type: 'snapshot', screen: '', cols: 80, rows: 24 })
    t.frame({ type: 'control', writable: false, clients: 2 })
    t.frame({ type: 'grid', cols: 160, rows: 40 })
    expect(t.onGrid).toHaveBeenCalledWith(160, 40)
    t.process.write('a')
    t.process.terminate?.()
    t.process.resize(90, 30)
    t.process.takeover?.()
    t.frame({ type: 'control', writable: true, clients: 2 })
    t.frame({ type: 'grid', cols: 50, rows: 16 })
    expect(t.onGrid).toHaveBeenCalledOnce()
    t.process.terminate?.()
    const exited = vi.fn()
    t.process.onExit(exited)
    t.frame({ type: 'exit', exitCode: -1 })
    expect(exited).toHaveBeenCalledOnce()
    t.process.detach?.()
    expect(t.send.mock.calls.map(([s]) => JSON.parse(s))).toEqual([{ type: 'takeover' }, { type: 'resize', cols: 90, rows: 30 }, { type: 'kill' }])
  })
})
