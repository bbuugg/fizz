/**
 * 防回归：内嵌信令服务使用独立的 `signalingListenToken` 启动鉴权；前端 `config` RPC 在
 * `signalingUrl` 指向本机内嵌端口时下发内嵌 Token，指向外部服务器时只下发外部 Token。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const startEmbeddedMock = vi.fn()
vi.mock('./embedded', () => ({
  startEmbeddedSignalingServer: (...args: unknown[]) => startEmbeddedMock(...args)
}))

import plugin from './index'

function makeCtx() {
  const handlers = new Map<string, () => unknown>()
  const ctx = {
    inject: (deps: string[], cb: (c: unknown) => void) => {
      const services = {
        ws: { handle: () => undefined },
        rpc: { handle: (m: string, fn: () => unknown) => handlers.set(m, fn) }
      }
      cb(services)
      void deps
    }
  }
  return { ctx, handlers }
}

function fakeEmbedded(port: number) {
  return {
    host: '0.0.0.0',
    port,
    close: vi.fn(async () => undefined)
  }
}

afterEach(() => {
  startEmbeddedMock.mockReset()
})

describe('meet 服务端内嵌信令 Token 接入', () => {
  it('内嵌监听优先用 signalingListenToken；本机内嵌地址返回内嵌 Token，外部地址返回外部 Token', async () => {
    startEmbeddedMock.mockResolvedValue(fakeEmbedded(8877))
    const { ctx, handlers } = makeCtx()
    const dispose = await plugin.apply(ctx, {
      signalingListenEnabled: true,
      signalingListenHost: '0.0.0.0',
      signalingListenPort: 8877,
      signalingListenToken: 'inner-pass',
      signalingToken: 'outer-pass',
      signalingUrl: 'ws://127.0.0.1:8877/ws'
    })
    await vi.waitFor(() => expect(startEmbeddedMock).toHaveBeenCalledTimes(1))
    expect(startEmbeddedMock.mock.calls[0][0].token).toBe('inner-pass')

    const config = handlers.get('config')!() as Record<string, unknown>
    expect(config.signalingToken).toBe('inner-pass')

    await dispose?.()
  })

  it('外部地址指向别的机器时，即便端口与内嵌监听相同，也只下发外部 Token（内嵌密码不外泄）', async () => {
    startEmbeddedMock.mockResolvedValue(fakeEmbedded(8878))
    const { ctx, handlers } = makeCtx()
    const dispose = await plugin.apply(ctx, {
      signalingListenEnabled: true,
      signalingListenPort: 8878,
      signalingListenToken: 'inner-pass',
      signalingToken: 'outer-pass',
      signalingUrl: 'ws://203.0.113.10:8878/ws'
    })
    await vi.waitFor(() => expect(startEmbeddedMock).toHaveBeenCalledTimes(1))
    const config = handlers.get('config')!() as Record<string, unknown>
    expect(config.signalingToken).toBe('outer-pass')
    await dispose?.()
  })

  it('专用内嵌 Token 留空时回退使用外部 signalingToken 启动内嵌监听', async () => {
    startEmbeddedMock.mockResolvedValue(fakeEmbedded(8879))
    const { ctx } = makeCtx()
    const dispose = await plugin.apply(ctx, {
      signalingListenEnabled: true,
      signalingListenPort: 8879,
      signalingListenToken: '',
      signalingToken: 'fallback-pass'
    })
    await vi.waitFor(() => expect(startEmbeddedMock).toHaveBeenCalledTimes(1))
    expect(startEmbeddedMock.mock.calls[0][0].token).toBe('fallback-pass')
    await dispose?.()
  })

  it('内嵌专属人数上限 / ICE 下发 / 房间列表开关 / 房间总数传给监听层，而本端 config 保持会议设置值', async () => {
    startEmbeddedMock.mockResolvedValue(fakeEmbedded(8880))
    const { ctx, handlers } = makeCtx()
    const dispose = await plugin.apply(ctx, {
      signalingListenEnabled: true,
      signalingListenPort: 8880,
      stunUrls: 'stun:meeting:3478',
      maxRoomSize: 20,
      signalingListenStunUrls: 'stun:inner:3478',
      signalingListenMaxRoomSize: 6,
      signalingListenMaxRooms: 4,
      signalingListenRoomListEnabled: false
    })
    await vi.waitFor(() => expect(startEmbeddedMock).toHaveBeenCalledTimes(1))
    const passed = startEmbeddedMock.mock.calls[0][0]
    expect(passed.maxRoomSize).toBe(6)
    expect(passed.maxRooms).toBe(4)
    expect(passed.roomListEnabled).toBe(false)
    expect(passed.iceServers).toEqual([{ urls: 'stun:inner:3478' }])

    // 会议设置自身的本端兜底 ICE 与人数上限不受内嵌专属配置影响
    const config = handlers.get('config')!() as Record<string, unknown>
    expect(config.maxRoomSize).toBe(20)
    expect(config.iceServers).toEqual([{ urls: 'stun:meeting:3478' }])
    await dispose?.()
  })
})
