/** 状态连接断开后，只有原登录收到 401 才能清除客户端登录。 */
import { afterEach, expect, it, vi } from 'vitest'
import { setUnauthorizedHandler } from './api'
import { openStateSocket } from './web-host'

afterEach(() => {
  setUnauthorizedHandler(null)
  vi.unstubAllGlobals()
})

it.each(['network', 'unauthorized', 'replaced'])('checks the original session on WS close: %s', async mode => {
  let token = 'original'
  let socket!: { onclose: (event: { reason: string }) => void }
  vi.stubGlobal('WebSocket', class {
    onclose!: (event: { reason: string }) => void
    constructor() { socket = this }
  })
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ token, serverBase: 'https://example.org' }) })
  const fetch = vi.fn(async () => {
    if (mode === 'network') throw new Error('offline')
    return new Response('{}', { status: 401 })
  })
  vi.stubGlobal('fetch', fetch)
  const logout = vi.fn()
  setUnauthorizedHandler(logout)
  openStateSocket()
  socket.onclose({ reason: '' })
  if (mode === 'replaced') token = 'next'
  await new Promise<void>(resolve => setImmediate(resolve))
  expect(fetch).toHaveBeenCalledOnce()
  expect(logout).toHaveBeenCalledTimes(mode === 'unauthorized' ? 1 : 0)
})
