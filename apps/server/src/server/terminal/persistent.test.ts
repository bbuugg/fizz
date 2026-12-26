/** 防止断开误杀 PTY、恢复时遗漏或重复输出，以及旁观端抢写或改变终端尺寸。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalChannelSink } from './channel'
import { TerminalSessions } from './persistent'

function setup() {
  const id = 'term-' + 'a'.repeat(32)
  const url = new URL(`http://local/?terminalId=${id}&workspaceId=w&conversationId=c&cols=80&rows=24`)
  const sessions = new TerminalSessions()
  const proc = { write: vi.fn(), resize: vi.fn(), kill: vi.fn() }
  let sink: TerminalChannelSink
  const create = vi.fn((s: TerminalChannelSink) => { sink = s; return proc })
  function attach() {
    const peer = { send: vi.fn(), onData: vi.fn(), onExit: vi.fn(), onProgress: vi.fn() }
    const client = sessions.connect(url, create, peer)
    return { client, peer }
  }
  return { sessions, url, id, proc, create, attach, output: (s: string) => sink.onData(Buffer.from(s)), exit: () => sink.onExit(0) }
}

describe('会话终端', () => {
  afterEach(() => { vi.useRealTimers() })

  it('详情按需返回启动位置、名称和在线数；退出后不能误改同名主机', () => {
    const t = setup()
    t.url.search = `?terminalId=${t.id}&localHostId=h&cols=80&rows=24&cwd=/code&shell=bash`
    const a = t.attach()
    const b = t.attach()
    expect(t.sessions.rename(t.id, '  build  ')).toBe(true)
    expect(t.sessions.details()).toMatchObject({ limit: 20, used: 1, sessions: [
      { id: t.id, cwd: '/code', shellId: 'bash', label: 'build', clients: 2 }
    ] })
    b.client.detach()
    expect(t.sessions.details().sessions[0].clients).toBe(1)
    a.client.kill()
    expect(t.sessions.rename(t.id, 'gone')).toBe(false)
    expect(t.sessions.details().used).toBe(0)
  })

  it('SSH 错误行不是就绪事件', async () => {
    const t = setup()
    t.url.searchParams.set('hostId', 'h')
    const a = t.attach()
    t.output('SSH 连接失败')
    await vi.waitFor(() => expect(a.peer.onData).toHaveBeenCalledOnce())
    expect(a.peer.onProgress).not.toHaveBeenCalledWith({ stage: 'ready' })
    t.exit()
  })

  it('空闲本机接回补就绪，控制端改变网格同步到观察端', async () => {
    const t = setup()
    t.attach().client.detach()
    t.output('prompt> ')
    const a = t.attach()
    const b = t.attach()
    await vi.waitFor(() => expect(b.peer.onProgress).toHaveBeenCalledWith({ stage: 'ready' }))
    a.client.resize(132, 42)
    expect(b.peer.send).toHaveBeenCalledWith({ type: 'grid', cols: 132, rows: 42 })
    a.client.kill()
  })

  it('SSH 在快照屏障前就绪也必须先分配控制权再通知一次', async () => {
    const t = setup()
    t.url.searchParams.set('hostId', 'h')
    const a = t.attach()
    t.create.mock.calls[0][0].onProgress({ stage: 'ready' })
    await vi.waitFor(() => expect(a.peer.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'control' })))
    expect(a.peer.onProgress).toHaveBeenCalledOnce()
    expect(a.peer.onProgress.mock.invocationCallOrder[0]).toBeGreaterThan(a.peer.send.mock.invocationCallOrder[1])
    a.client.kill()
  })

  it('独立 SSH 按主机隔离，恢复空闲 shell 时补发就绪，删除主机后不能重建', async () => {
    const t = setup()
    t.url.search = `?terminalId=${t.id}&hostId=h&cols=80&rows=24`
    const a = t.attach().client
    t.create.mock.calls[0][0].onProgress({ stage: 'ready' })
    a.bind('c')
    a.detach()
    expect(t.sessions.summary()).toEqual([{ id: t.id, kind: 'ssh', ownerId: 'h' }])
    t.url.searchParams.set('resume', '1')
    t.url.searchParams.set('hostId', 'other')
    expect(t.attach).toThrow(/不属于/)
    t.url.searchParams.set('hostId', 'h')
    const b = t.attach()
    await vi.waitFor(() => expect(b.peer.onProgress).toHaveBeenCalledWith({ stage: 'ready' }))
    t.sessions.closeHost('h')
    expect(t.sessions.summary()).toEqual([])
    expect(t.proc.kill).toHaveBeenCalledOnce()
    expect(t.attach).toThrow(/过期/)
    expect(t.create).toHaveBeenCalledOnce()
  })

  it('同一主机可多开，独立连接离开后保留一天，远端工作区不进入主机索引', () => {
    vi.useFakeTimers()
    const t = setup()
    t.url.searchParams.set('hostId', 'h')
    t.attach()
    const ids = ['b', 'c'].map(c => 'term-' + c.repeat(32))
    for (const id of ids) {
      t.url.search = `?terminalId=${id}&hostId=h&cols=80&rows=24`
      t.attach().client.detach()
    }
    vi.advanceTimersByTime(86_399_999)
    expect(t.sessions.summary()).toEqual([
      { id: t.id, kind: 'conversation', ownerId: 'c' },
      ...ids.map(id => ({ id, kind: 'ssh' as const, ownerId: 'h' }))
    ])
    vi.advanceTimersByTime(1)
    expect(t.sessions.summary()).toEqual([{ id: t.id, kind: 'conversation', ownerId: 'c' }])
    t.sessions.closeHost('h')
  })

  it('跨端索引只在创建、绑定和退出时更新，重连和输出不会重复触发', () => {
    const t = setup()
    const changes: { id: string; kind: string; ownerId: string }[][] = []
    t.sessions.onChange(() => changes.push(t.sessions.summary()))
    const first = t.attach()
    t.attach()
    first.client.detach()
    t.output('ok')
    t.exit()
    t.url.searchParams.delete('conversationId')
    const draft = t.attach()
    expect(t.sessions.summary()).toEqual([])
    draft.client.bind('other')
    draft.client.kill()
    expect(changes).toEqual([
      [{ id: t.id, kind: 'conversation', ownerId: 'c' }],
      [],
      [{ id: t.id, kind: 'conversation', ownerId: 'other' }],
      []
    ])
  })

  it('重连使用同一进程，快照截止于接入点，后续帧只推一次', async () => {
    const t = setup()
    t.attach().client.detach()
    t.output('离线期间\r\n')
    t.url.searchParams.set('resume', '1')
    const { peer } = t.attach()
    t.output('实时输出')
    await vi.waitFor(() => expect(peer.onData).toHaveBeenCalledOnce())
    const screen = peer.send.mock.calls[0][0].screen
    expect(screen).toContain('离线期间')
    expect(screen).not.toContain('实时输出')
    expect(peer.onData).toHaveBeenCalledWith(Buffer.from('实时输出'))
    expect(t.create).toHaveBeenCalledOnce()
    t.exit()
    expect(peer.onExit).toHaveBeenCalledWith(0)
    expect(t.attach).toThrow(/过期/)
  })

  it('主动结束终端的退出回调带 killed 标记（编排层据此静默取消，不当作失败唤醒主 Agent）', () => {
    const t = setup()
    const { peer } = t.attach()
    expect(t.sessions.kill(t.id)).toBe(true)
    expect(peer.onExit).toHaveBeenCalledWith(-1, true)
  })

  it('单端控制，接管后旧连接的写入、改尺寸与结束无效', () => {
    const t = setup()
    const a = t.attach().client
    const b = t.attach().client
    b.write('blocked')
    b.takeover()
    a.write('blocked')
    a.resize(100, 40)
    a.kill()
    expect(t.sessions.close('c', 'w', t.id)).toBe(false)
    expect(t.proc.kill).not.toHaveBeenCalled()
    expect(t.proc.resize).not.toHaveBeenCalled()
    b.write('ok')
    b.detach()
    a.write('again')
    expect(t.proc.write.mock.calls).toEqual([['ok'], ['again']])
    t.sessions.closeConversation('c')
    expect(t.proc.kill).toHaveBeenCalledOnce()
  })

  it('绑定草稿后按会话和工作区隔离，最后一端离开才计时，重连撤销回收', () => {
    vi.useFakeTimers()
    const t = setup()
    t.url.searchParams.delete('conversationId')
    const a = t.attach().client
    a.bind('c')
    a.detach()
    expect(t.sessions.list('c', 'w')).toHaveLength(1)
    expect(t.sessions.list('c', 'other')).toEqual([])
    expect(t.sessions.close('other', 'w', t.id)).toBe(false)
    expect(t.attach).toThrow(/不属于/)
    t.url.searchParams.set('conversationId', 'c')
    vi.advanceTimersByTime(3600_000)
    const b = t.attach().client
    vi.advanceTimersByTime(86_400_000)
    expect(t.proc.kill).not.toHaveBeenCalled()
    b.detach()
    vi.advanceTimersByTime(86_400_000)
    expect(t.proc.kill).toHaveBeenCalledOnce()
    expect(t.sessions.list('c', 'w')).toEqual([])
  })

  it('在线终端默认不允许 HTTP 回收，但用户显式关标签 / 停止可强制结束', () => {
    const t = setup()
    t.attach()
    expect(t.sessions.close('c', 'w', t.id)).toBe(false)
    expect(t.proc.kill).not.toHaveBeenCalled()
    expect(t.sessions.close('other', 'w', t.id, { force: true })).toBe(false)
    expect(t.sessions.close('c', 'w', t.id, { force: true })).toBe(true)
    expect(t.proc.kill).toHaveBeenCalledOnce()
    expect(t.sessions.summary()).toEqual([])
  })

  it('单条主机终端可手动结束，会话终端与会话终端 id 不能被主机接口误杀', () => {
    const t = setup()
    const hostId = 'term-' + 'b'.repeat(32)
    t.sessions.connect(new URL(`http://local/?terminalId=${hostId}&hostId=h&cols=80&rows=24`), t.create, {
      send: vi.fn(), onData: vi.fn(), onExit: vi.fn(), onProgress: vi.fn()
    })
    expect(t.sessions.closeHostTerminal(hostId)).toBe(true)
    expect(t.sessions.summary()).toEqual([])
    t.attach()
    expect(t.sessions.closeHostTerminal(t.id)).toBe(false)
    expect(t.sessions.closeHostTerminal('term-' + 'c'.repeat(32))).toBe(false)
    expect(t.sessions.summary()).toEqual([{ id: t.id, kind: 'conversation', ownerId: 'c' }])
  })

  it('编排观察端只读旁听，不抢 owner；后续 UI 客户端仍可写、可改尺寸，观察端也收得到退出', async () => {
    const t = setup()
    const observer = { send: vi.fn(), onData: vi.fn(), onExit: vi.fn(), onProgress: vi.fn() }
    const control = { send: vi.fn(), onData: vi.fn(), onExit: vi.fn(), onProgress: vi.fn() }
    t.sessions.connect(t.url, t.create, observer, undefined, { observer: true })
    const client = t.sessions.connect(t.url, t.create, control)
    client.write('from-ui')
    client.resize(100, 40)
    expect(t.proc.write).toHaveBeenCalledWith('from-ui')
    expect(t.proc.resize).toHaveBeenCalledWith(100, 40)
    await vi.waitFor(() => {
      expect(control.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'control', writable: true, clients: 1 }))
      expect(observer.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'control', writable: false, clients: 1 }))
    })
    t.output('hello')
    await vi.waitFor(() => expect(observer.onData).toHaveBeenCalledWith(Buffer.from('hello')))
    t.exit()
    expect(observer.onExit).toHaveBeenCalledWith(0)
  })
})
