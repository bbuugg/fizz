/**
 * 主机密钥确认闸门单测：钉住「失败一律关闭」与并发去重。
 *
 * 用户在对话框里迟迟不答 / 连接被取消 / 答复根本没命中待决请求 —— 这些情况都必须
 * 让连接层收到 `approved: false`，绝不因为 Promise 悬空而静默放行。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  pending: new Map<
    string,
    { waiters: Array<(d: { approved: boolean; reason?: string }) => void>; timer?: NodeJS.Timeout; host: string; port: number }
  >(),
  inflight: new Map<string, string>(),
  rejected: new Set<string>(),
  sessionTrusted: new Map<string, { fingerprint: string; algorithm: string }>(),
  emitServerEvent: vi.fn()
}))

vi.mock('../state', () => ({
  emitServerEvent: mocks.emitServerEvent,
  pendingHostKeyChecks: mocks.pending,
  inflightHostKeyChecks: mocks.inflight,
  rejectedHostKeys: mocks.rejected,
  sessionTrustedHostKeys: mocks.sessionTrusted
}))

import {
  findSessionTrustedHostKey,
  forgetSessionHostKey,
  isHostKeyRejected,
  requestHostKeyCheck,
  resolveHostKeyCheck
} from './host-key-gate'

describe('host-key-gate', () => {
  beforeEach(() => {
    mocks.pending.clear()
    mocks.inflight.clear()
    mocks.rejected.clear()
    mocks.sessionTrusted.clear()
    mocks.emitServerEvent.mockClear()
  })

  it('请求广播事件并挂起；答复批准后所有 waiter 收到 approved', async () => {
    const promise = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519'
    })
    expect(mocks.emitServerEvent).toHaveBeenCalledTimes(1)
    const event = mocks.emitServerEvent.mock.calls[0][0]
    expect(event.type).toBe('ssh:host-key-check')
    expect(mocks.pending.size).toBe(1)

    expect(resolveHostKeyCheck(event.id, { approved: true })).toBe(true)
    await expect(promise).resolves.toEqual({ approved: true })
    expect(mocks.pending.size).toBe(0)
    expect(mocks.inflight.size).toBe(0)
    expect(mocks.emitServerEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ssh:host-key-check-resolved', approved: true })
    )
  })

  it('并发首连同一 host:port 复用一个待决请求（只弹一次，共享答复）', async () => {
    const first = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519'
    })
    const second = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519'
    })
    expect(mocks.emitServerEvent).toHaveBeenCalledTimes(1)
    expect(mocks.pending.size).toBe(1)

    const id = mocks.emitServerEvent.mock.calls[0][0].id
    resolveHostKeyCheck(id, { approved: false })
    await expect(first).resolves.toEqual({ approved: false, reason: 'rejected' })
    await expect(second).resolves.toEqual({ approved: false, reason: 'rejected' })
  })

  it.each([
    { fingerprint: 'SHA256:other', algorithm: 'ssh-ed25519' },
    { fingerprint: 'SHA256:x', algorithm: 'ssh-rsa' }
  ])('同地址不同密钥不共享批准：%j', async (other) => {
    const first = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519'
    })
    const second = requestHostKeyCheck({ host: 'EXAMPLE.COM', port: 22, ...other })
    const id = mocks.emitServerEvent.mock.calls[0][0].id
    resolveHostKeyCheck(id, { approved: true })
    await expect(first).resolves.toEqual({ approved: true })
    await expect(second).resolves.toEqual({ approved: false, reason: 'mismatch' })
    expect(mocks.emitServerEvent.mock.calls.filter(([event]) => event.type === 'ssh:host-key-check')).toHaveLength(1)
  })

  it('不同 host:port 各自弹窗，互不复用', () => {
    requestHostKeyCheck({ host: 'a', port: 22, fingerprint: 'SHA256:a', algorithm: 'ssh-ed25519' })
    requestHostKeyCheck({ host: 'b', port: 2222, fingerprint: 'SHA256:b', algorithm: 'ssh-ed25519' })
    expect(mocks.emitServerEvent).toHaveBeenCalledTimes(2)
    expect(mocks.pending.size).toBe(2)
  })

  it('超时自动拒绝并广播 resolved', async () => {
    const promise = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519', timeoutMs: 5
    })
    await expect(promise).resolves.toEqual({ approved: false, reason: 'timeout' })
    expect(mocks.pending.size).toBe(0)
    expect(mocks.emitServerEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ssh:host-key-check-resolved', approved: false, reason: 'timeout' })
    )
  })

  it('取消（signal abort）只拒绝这一条连接；最后一个 waiter 取消后收尾并广播 resolved', async () => {
    const promise = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519', timeoutMs: 60_000
    })
    const controller = new AbortController()
    const joined = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519',
      signal: controller.signal
    })
    controller.abort()
    await expect(joined).resolves.toEqual({ approved: false, reason: 'cancelled' })
    // 共享请求还在等首条连接答复，不能被一并取消
    expect(mocks.pending.size).toBe(1)
    expect(isHostKeyRejected('example.com', 22)).toBe(false)
    const id = mocks.emitServerEvent.mock.calls[0][0].id
    resolveHostKeyCheck(id, { approved: true })
    await expect(promise).resolves.toEqual({ approved: true })

    const solo = requestHostKeyCheck({
      host: 'solo.example', port: 22, fingerprint: 'SHA256:s', algorithm: 'ssh-ed25519', timeoutMs: 60_000
    })
    const c2 = new AbortController()
    const soloSignal = requestHostKeyCheck({
      host: 'solo.example', port: 22, fingerprint: 'SHA256:s', algorithm: 'ssh-ed25519', signal: c2.signal
    })
    // 原请求没有 signal，单独再发一个带 signal 的会并入同一待决；这里用 abort 取消它仍不影响原请求
    c2.abort()
    await expect(soloSignal).resolves.toEqual({ approved: false, reason: 'cancelled' })
    expect(mocks.pending.size).toBe(1)
    const soloId = mocks.emitServerEvent.mock.calls.find((c) => c[0].host === 'solo.example')?.[0].id
    resolveHostKeyCheck(soloId, { approved: false })
    await expect(solo).resolves.toEqual({ approved: false, reason: 'rejected' })
  })

  it('所有 waiter 都被取消时收尾待决请求并广播 cancelled', async () => {
    const controller = new AbortController()
    const promise = requestHostKeyCheck({
      host: 'solo.example', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519',
      timeoutMs: 60_000, signal: controller.signal
    })
    controller.abort()
    await expect(promise).resolves.toEqual({ approved: false, reason: 'cancelled' })
    expect(mocks.pending.size).toBe(0)
    expect(mocks.inflight.size).toBe(0)
    expect(mocks.emitServerEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ssh:host-key-check-resolved', approved: false, reason: 'cancelled' })
    )
  })

  it('答复 id 不存在时返回 false（待决已失效，不影响状态）', () => {
    expect(resolveHostKeyCheck('no-such-id', { approved: true })).toBe(false)
  })

  it('仅本次运行批准：不落盘，只在会话信任表里记指纹；可清除', async () => {
    const promise = requestHostKeyCheck({
      host: 'Example.COM', port: 22, fingerprint: 'SHA256:once', algorithm: 'ssh-ed25519'
    })
    const id = mocks.emitServerEvent.mock.calls[0][0].id
    expect(resolveHostKeyCheck(id, { approved: true, remember: false })).toBe(true)
    await expect(promise).resolves.toEqual({ approved: true, remember: false })
    expect(mocks.sessionTrusted.size).toBe(1)
    expect(findSessionTrustedHostKey('example.com', 22)).toEqual({
      fingerprint: 'SHA256:once',
      algorithm: 'ssh-ed25519'
    })
    expect(isHostKeyRejected('example.com', 22)).toBe(false)

    forgetSessionHostKey('example.com', 22)
    expect(findSessionTrustedHostKey('example.com', 22)).toBeUndefined()
  })

  it('永久信任（remember 缺省 / true）不写会话信任表', async () => {
    const promise = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:p', algorithm: 'ssh-ed25519'
    })
    const id = mocks.emitServerEvent.mock.calls[0][0].id
    resolveHostKeyCheck(id, { approved: true, remember: true })
    await expect(promise).resolves.toEqual({ approved: true })
    expect(mocks.sessionTrusted.size).toBe(0)
  })

  it('用户拒绝后再次请求直接拒绝，不再重复广播弹窗事件', async () => {
    const first = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519'
    })
    const id = mocks.emitServerEvent.mock.calls[0][0].id
    resolveHostKeyCheck(id, { approved: false })
    await expect(first).resolves.toEqual({ approved: false, reason: 'rejected' })
    expect(isHostKeyRejected('example.com', 22)).toBe(true)

    mocks.emitServerEvent.mockClear()
    await expect(
      requestHostKeyCheck({
        host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519'
      })
    ).resolves.toEqual({ approved: false, reason: 'rejected' })
    expect(mocks.emitServerEvent).not.toHaveBeenCalled()
  })

  it('显式重试（打开终端）force 可重新弹窗；批准后清除拒绝记录', async () => {
    const first = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519'
    })
    resolveHostKeyCheck(mocks.emitServerEvent.mock.calls[0][0].id, { approved: false })
    await first
    mocks.emitServerEvent.mockClear()

    const retry = requestHostKeyCheck({
      host: 'example.com', port: 22, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519', force: true
    })
    expect(mocks.emitServerEvent).toHaveBeenCalledTimes(1)
    resolveHostKeyCheck(mocks.emitServerEvent.mock.calls[0][0].id, { approved: true })
    await expect(retry).resolves.toEqual({ approved: true })
    expect(isHostKeyRejected('example.com', 22)).toBe(false)
  })
})
