/** 防回归：取消不只针对密钥弹窗；认证和跳板 forwardOut 无回调时也必须立即收尾。 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ResolvedSshHost } from '@fizz/workspace'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  ready: false, clients: [] as Array<{ end: ReturnType<typeof vi.fn> }>,
  forward: vi.fn(), resolve: vi.fn()
}))
vi.mock('ssh2', () => ({ Client: class extends EventEmitter {
  constructor() { super(); mocks.clients.push(this) }
  connect() { if (mocks.ready) queueMicrotask(() => this.emit('ready')); return this }
  end = vi.fn()
  forwardOut = mocks.forward
} }))
vi.mock('../state', () => ({ domain: {
  resolveSshHost: mocks.resolve,
  findTrustedHostKey: () => ({ fingerprint: 'trusted', algorithm: 'ssh-ed25519' })
} }))
vi.mock('./host-key-gate', () => ({
  HOST_KEY_PROMPT_TIMEOUT_MS: 120_000, findSessionTrustedHostKey: vi.fn(), isHostKeyRejected: vi.fn(), requestHostKeyCheck: vi.fn()
}))
vi.mock('@fizz/workspace', () => ({ appLog: { info: vi.fn(), error: vi.fn() } }))
import { connectWithJumps } from './connect'
const target: ResolvedSshHost = { id: 'target', name: 'target', host: 'target.example', port: 22, username: 'u', authType: 'password', charset: 'utf-8', keepaliveInterval: 30 }
beforeEach(() => { vi.clearAllMocks(); mocks.clients.length = 0; mocks.ready = false })
it('认证尚未 ready 时取消立即拒绝并关闭链', async () => {
  const controller = new AbortController()
  const result = connectWithJumps(target, { signal: controller.signal })
  controller.abort()
  await expect(result).rejects.toThrow(/取消/)
  expect(mocks.clients[0]!.end).toHaveBeenCalled()
})
it('forwardOut 尚无回调时取消立即拒绝，迟到通道必须销毁', async () => {
  mocks.ready = true
  mocks.resolve.mockReturnValue({ ...target, id: 'jump', jumpHostId: undefined })
  let complete!: (error: null, stream: PassThrough) => void
  mocks.forward.mockImplementation((_src, _port, _dest, _destPort, cb) => { complete = cb })
  const controller = new AbortController()
  const result = connectWithJumps({ ...target, jumpHostId: 'jump' }, { signal: controller.signal })
  await vi.waitFor(() => expect(mocks.forward).toHaveBeenCalled())
  controller.abort()
  await expect(result).rejects.toThrow(/取消/)
  const late = new PassThrough()
  complete(null, late)
  expect(late.destroyed).toBe(true)
  expect(mocks.clients).toHaveLength(1)
})
