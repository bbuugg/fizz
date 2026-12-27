/**
 * 防回归：插件目录调整后入口仍能挂载信令；覆盖成员进出、定向信令、断连清理与人数上限。
 */
import { describe, expect, it } from 'vitest'
import { MeetingHub, type HubConnection } from './hub'

function fakeConn(query: Record<string, string> = {}): HubConnection & {
  sent: Array<Record<string, any>>
  closedWith: number[]
  emitMessage(text: string): void
  emitClose(): void
} {
  const msgSubs = new Set<(data: string) => void>()
  const closeSubs = new Set<() => void>()
  const conn = {
    query,
    sent: [] as Array<Record<string, any>>,
    closedWith: [] as number[],
    send(data: string) {
      conn.sent.push(JSON.parse(data))
    },
    onMessage(cb: (data: string) => void) {
      msgSubs.add(cb)
      return () => msgSubs.delete(cb)
    },
    onClose(cb: () => void) {
      closeSubs.add(cb)
      return () => closeSubs.delete(cb)
    },
    close(code = 1000) {
      conn.closedWith.push(code)
    },
    emitMessage(text: string) {
      for (const cb of [...msgSubs]) cb(text)
    },
    emitClose() {
      for (const cb of [...closeSubs]) cb()
    }
  }
  return conn
}

function types(conn: { sent: Array<Record<string, any>> }, type: string) {
  return conn.sent.filter((m) => m.type === type)
}

describe('MeetingHub 信令房间', () => {
  it('从插件根入口挂载后，信令入房与房间列表共享状态', async () => {
    const { default: plugin } = await import('../../index')
    let connect!: (conn: HubConnection) => void
    let listRooms!: () => { rooms: unknown[] }
    const ctx = {
      inject: (_deps: string[], register: (services: unknown) => void) => register(ctx),
      ws: { handle: (fn: typeof connect) => { connect = fn } },
      rpc: { handle: (name: string, fn: typeof listRooms) => { if (name === 'listRooms') listRooms = fn } }
    }
    plugin.apply(ctx, {})
    const conn = fakeConn({ room: '123456', name: 'A' })
    connect(conn)
    expect(listRooms().rooms).toMatchObject([{ id: '123456', count: 1 }])
    conn.emitClose()
    expect(listRooms().rooms).toEqual([])
  })

  it('非法房间号发错误并以 1008 关闭，不建房间', () => {
    const hub = new MeetingHub()
    const c = fakeConn({ room: 'bad room', name: 'A' })
    hub.handleConnection(c)
    expect(types(c, 'error')).toHaveLength(1)
    expect(c.closedWith).toContain(1008)
    expect(hub.listRooms()).toEqual([])
  })

  it('入房下发已有成员与 ICE 配置、向老成员广播 peer-joined；定向信令盖章 from 且只给目标', () => {
    const hub = new MeetingHub({ iceServers: [{ urls: 'stun:custom:3478' }] })
    const a = fakeConn({ room: 'r1', name: '甲' })
    const b = fakeConn({ room: 'r1', name: '乙' })
    const c = fakeConn({ room: 'r1', name: '丙' })
    hub.handleConnection(a)
    hub.handleConnection(b)
    hub.handleConnection(c)

    const welcomeA = types(a, 'welcome')[0]!
    const welcomeB = types(b, 'welcome')[0]!
    expect(welcomeA.peers).toEqual([])
    expect(welcomeB.peers).toEqual([{ id: welcomeA.selfId, name: '甲' }])
    expect(welcomeB.iceServers).toEqual([{ urls: 'stun:custom:3478' }])
    expect(types(a, 'peer-joined')).toHaveLength(2)
    expect(types(c, 'peer-joined')).toHaveLength(0)

    a.emitMessage(JSON.stringify({ type: 'signal', to: welcomeB.selfId, data: { kind: 'offer', sdp: 'v=0' } }))
    const got = types(b, 'signal')
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ from: welcomeA.selfId, fromName: '甲', data: { kind: 'offer', sdp: 'v=0' } })
    expect(types(c, 'signal')).toHaveLength(0)

    // 冒充 from 不生效（hub 只读 msg.data 与 msg.to）
    a.emitMessage(JSON.stringify({ type: 'signal', from: 'spoof', to: welcomeB.selfId, data: { kind: 'ice', candidate: null } }))
    expect(types(b, 'signal')[1]!.from).toBe(welcomeA.selfId)
  })

  it('chat-to 兜底只投给目标成员并裁剪控制内容', () => {
    const hub = new MeetingHub()
    const a = fakeConn({ room: 'r2', name: '甲' })
    const b = fakeConn({ room: 'r2', name: '乙' })
    const c = fakeConn({ room: 'r2', name: '丙' })
    hub.handleConnection(a)
    hub.handleConnection(b)
    hub.handleConnection(c)
    const bId = types(b, 'welcome')[0]!.selfId
    a.emitMessage(JSON.stringify({ type: 'chat-to', to: bId, message: { id: 'm1', content: '  在吗  ', timestamp: 1 } }))
    expect(types(b, 'chat-relay')).toEqual([
      { type: 'chat-relay', from: types(a, 'welcome')[0]!.selfId, name: '甲', message: { id: 'm1', content: '在吗', timestamp: 1 } }
    ])
    expect(types(c, 'chat-relay')).toHaveLength(0)
  })

  it('断连广播 peer-left、房间清空后回收、disposer 重复调用不重复广播；人数上限拦截', () => {
    const hub = new MeetingHub({ maxRoomSize: 2 })
    const a = fakeConn({ room: 'r3', name: 'A' })
    const b = fakeConn({ room: 'r3', name: 'B' })
    const c = fakeConn({ room: 'r3', name: 'C' })
    const disposeA = hub.handleConnection(a)
    const disposeB = hub.handleConnection(b)
    hub.handleConnection(c)
    expect(c.closedWith).toContain(1008)
    expect(types(c, 'error')[0]!.message).toContain('人数已满')
    expect(hub.listRooms()).toEqual([{ id: 'r3', count: 2, startedAt: hub.listRooms()[0]!.startedAt }])

    disposeA()
    disposeA()
    b.emitClose()
    expect(types(b, 'peer-left')).toHaveLength(1)
    expect(types(b, 'peer-left')[0]!.peerId).toBe(types(a, 'welcome')[0]!.selfId)
    expect(hub.listRooms()).toEqual([])
    disposeB()
  })

  it('maxRooms 限制同时存在的房间总数：超限拒绝新房但允许加入已有房，清空后可再建；0 不限', () => {
    const hub = new MeetingHub({ maxRooms: 2 })
    const a1 = fakeConn({ room: 'room-a', name: 'A' })
    hub.handleConnection(a1)
    hub.handleConnection(fakeConn({ room: 'room-b', name: 'B' }))
    const c1 = fakeConn({ room: 'room-c', name: 'C' })
    hub.handleConnection(c1)
    expect(c1.closedWith).toContain(1008)
    expect(types(c1, 'error')[0]!.message).toContain('上限')
    expect(hub.listRooms().map((r) => r.id).sort()).toEqual(['room-a', 'room-b'])

    // 加入已有房间不受房间总数上限影响
    const extraA = fakeConn({ room: 'room-a', name: 'A2' })
    hub.handleConnection(extraA)
    expect(types(extraA, 'welcome')).toHaveLength(1)

    // room-a 还有人退出但房间未清空时仍不能新建；全部退出回收房间后可再建
    a1.emitClose()
    const c2 = fakeConn({ room: 'room-c', name: 'C2' })
    hub.handleConnection(c2)
    expect(c2.closedWith).toContain(1008)
    extraA.emitClose()
    expect(hub.listRooms().find((r) => r.id === 'room-a')).toBeUndefined()
    const c3 = fakeConn({ room: 'room-c', name: 'C3' })
    hub.handleConnection(c3)
    expect(types(c3, 'welcome')).toHaveLength(1)

    const unlimited = new MeetingHub({ maxRooms: 0 })
    for (let i = 0; i < 5; i++) unlimited.handleConnection(fakeConn({ room: `u${i}`, name: 'U' }))
    expect(unlimited.listRooms()).toHaveLength(5)
  })

  it('房间密码：建房带密码启用、缺失/错误密码拒绝、正确密码可入；列表只暴露 hasPassword', () => {
    const hub = new MeetingHub()
    const owner = fakeConn({ room: 'secret', name: 'A', password: 'p@ss 1' })
    hub.handleConnection(owner)
    expect(types(owner, 'welcome')).toHaveLength(1)
    expect(hub.listRooms()).toEqual([
      { id: 'secret', count: 1, startedAt: hub.listRooms()[0]!.startedAt, hasPassword: true }
    ])

    const noPass = fakeConn({ room: 'secret', name: 'B' })
    hub.handleConnection(noPass)
    expect(types(noPass, 'error')[0]!.message).toBe('房间密码错误')
    expect(noPass.closedWith).toContain(1008)

    const wrong = fakeConn({ room: 'secret', name: 'C', password: 'wrong' })
    hub.handleConnection(wrong)
    expect(types(wrong, 'error')[0]!.message).toBe('房间密码错误')
    expect(wrong.closedWith).toContain(1008)

    const ok = fakeConn({ room: 'secret', name: 'D', password: 'p@ss 1' })
    hub.handleConnection(ok)
    expect(types(ok, 'welcome')).toHaveLength(1)
    expect(hub.listRooms()[0]!.count).toBe(2)

    const open = fakeConn({ room: 'open-room', name: 'E' })
    hub.handleConnection(open)
    expect(hub.listRooms().find((r) => r.id === 'open-room')?.hasPassword).toBeUndefined()

    // 房间清空回收后密码不残留，重建可重新决定是否加密
    owner.emitClose()
    ok.emitClose()
    expect(hub.listRooms().find((r) => r.id === 'secret')).toBeUndefined()
    const recreated = fakeConn({ room: 'secret', name: 'F' })
    hub.handleConnection(recreated)
    expect(types(recreated, 'welcome')).toHaveLength(1)
  })

  it('房间新建 / 人数变化 / 回收时回调最新房间列表（供大厅广播）', () => {
    const snapshots: Array<Array<{ id: string; count: number }>> = []
    const hub = new MeetingHub({
      onRoomsChanged: (rooms) => snapshots.push(rooms.map((r) => ({ id: r.id, count: r.count })))
    })
    const a = fakeConn({ room: 'watch-room', name: 'A' })
    const b = fakeConn({ room: 'watch-room', name: 'B' })
    hub.handleConnection(a)
    expect(snapshots.at(-1)).toEqual([{ id: 'watch-room', count: 1 }])
    hub.handleConnection(b)
    expect(snapshots.at(-1)).toEqual([{ id: 'watch-room', count: 2 }])
    a.emitClose()
    expect(snapshots.at(-1)).toEqual([{ id: 'watch-room', count: 1 }])
    b.emitClose()
    expect(snapshots.at(-1)).toEqual([])
  })
})
