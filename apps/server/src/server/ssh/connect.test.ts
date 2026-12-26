/**
 * SSH 连接层单测（不连真实主机）。
 *
 * 两组回归：
 * 1. 保活配 0 = 关闭 —— 连接层曾把它当成「没配」换成 30 秒兜底。
 * 2. 主机密钥校验（TOFU）：已信任一致放行 / 指纹变更 fail closed / 未知触发确认且
 *    只有批准才落库 / 无确认通道时拒绝 / 每跳独立 verifier / 未知主机放宽 readyTimeout。
 *    这些是安全不变量 —— 任何「静默放行」的回归都会让中间人攻击得逞。
 */
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  capturedConfigs: [] as Array<Record<string, unknown>>,
  findTrustedHostKey: vi.fn(),
  trustHostKey: vi.fn(),
  requestHostKeyCheck: vi.fn(),
  isHostKeyRejected: vi.fn(),
  findSessionTrustedHostKey: vi.fn()
}))

vi.mock('../state', () => ({
  domain: {
    resolveSshHost: vi.fn(),
    findTrustedHostKey: mocks.findTrustedHostKey,
    trustHostKey: mocks.trustHostKey
  },
  emitServerEvent: vi.fn(),
  pendingHostKeyChecks: new Map(),
  inflightHostKeyChecks: new Map()
}))

vi.mock('./host-key-gate', () => ({
  HOST_KEY_PROMPT_TIMEOUT_MS: 120_000,
  requestHostKeyCheck: mocks.requestHostKeyCheck,
  isHostKeyRejected: mocks.isHostKeyRejected,
  findSessionTrustedHostKey: mocks.findSessionTrustedHostKey
}))

vi.mock('ssh2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ssh2')>()
  const { EventEmitter } = await import('node:events')
  class FakeClient extends EventEmitter {
    connect(config: Record<string, unknown>): void {
      mocks.capturedConfigs.push(config)
      queueMicrotask(() => {
        this.emit('connect')
        this.emit('handshake')
        const verifier = config.hostVerifier as
          | ((key: Buffer, cb: (ok: boolean) => void) => void)
          | undefined
        if (!verifier) {
          this.emit('ready')
          return
        }
        // 固定 key blob：算法 ssh-ed25519，指纹 SHA256:M5Gar...（见 host-key.test.ts）
        const key = Buffer.concat([
          Buffer.from([0, 0, 0, 11]),
          Buffer.from('ssh-ed25519'),
          Buffer.from([0, 0, 0, 3]),
          Buffer.from('abc')
        ])
        verifier(key, (ok: boolean) => {
          if (ok) this.emit('ready')
          else this.emit('error', new Error('Host key verification failed.'))
        })
      })
    }
    end(): void {}
  }
  return { ...actual, Client: FakeClient }
})

import { buildHopConfig, connectWithJumps, hostKeyRejectionOf } from './connect'
import type { ResolvedSshHost } from '@fizz/workspace'

const TRUSTED_FP = 'SHA256:M5GarTXVvmWSS9HqWc7YXD2KtdT3lo+K0c7JiiZoaFQ'

function host(overrides: Partial<ResolvedSshHost> = {}): ResolvedSshHost {
  return {
    id: 'h1',
    name: '测试机',
    host: 'example.com',
    port: 22,
    username: 'root',
    authType: 'password',
    password: 'secret',
    charset: 'utf-8',
    keepaliveInterval: 30,
    ...overrides
  }
}

function reset(): void {
  mocks.capturedConfigs.length = 0
  mocks.findTrustedHostKey.mockReset()
  mocks.trustHostKey.mockReset()
  mocks.requestHostKeyCheck.mockReset()
  mocks.isHostKeyRejected.mockReset()
  mocks.findSessionTrustedHostKey.mockReset()
}

describe('buildHopConfig', () => {
  it('保活 0（关闭）原样传 0，不回落 30 秒', () => {
    expect(buildHopConfig(host({ keepaliveInterval: 0 })).keepaliveInterval).toBe(0)
  })

  it('配置是秒、ssh2 要毫秒', () => {
    expect(buildHopConfig(host({ keepaliveInterval: 45 })).keepaliveInterval).toBe(45_000)
  })

  it('原始 buildHopConfig 不装 hostVerifier（校验由 buildVerifiedHopConfig 加）', () => {
    expect(buildHopConfig(host()).hostVerifier).toBeUndefined()
  })
})

/** 拿到最近一次连接的 hostVerifier（在 fake client 触发 KEX 前调用） */
function verifierOf(config: Record<string, unknown>) {
  return config.hostVerifier as (key: Buffer, cb: (ok: boolean) => void) => void
}

describe('connectWithJumps 主机密钥校验', () => {
  it('已信任且指纹一致 → 放行，不弹确认', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue({ fingerprint: TRUSTED_FP, algorithm: 'ssh-ed25519' })
    await connectWithJumps(host())
    expect(mocks.requestHostKeyCheck).not.toHaveBeenCalled()
    expect(mocks.trustHostKey).not.toHaveBeenCalled()
  })

  it('指纹变更 → 拒绝连接，不弹确认（疑似 MITM）', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue({ fingerprint: 'SHA256:DIFFERENT', algorithm: 'ssh-ed25519' })
    await expect(connectWithJumps(host())).rejects.toThrow(/主机密钥已变更/)
    expect(mocks.requestHostKeyCheck).not.toHaveBeenCalled()
  })

  it('未知主机 → 触发确认；批准且落库后才放行', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.requestHostKeyCheck.mockResolvedValue({ approved: true })
    await connectWithJumps(host())
    expect(mocks.requestHostKeyCheck).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'example.com', port: 22, fingerprint: TRUSTED_FP })
    )
    expect(mocks.trustHostKey).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'example.com', port: 22, fingerprint: TRUSTED_FP })
    )
  })

  it('未知主机 → 用户拒绝 → 拒绝连接且不落库', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.requestHostKeyCheck.mockResolvedValue({ approved: false, reason: 'rejected' })
    await expect(connectWithJumps(host())).rejects.toThrow(/拒绝信任/)
    expect(mocks.trustHostKey).not.toHaveBeenCalled()
  })

  it('无确认通道（超时）→ fail closed，给出可操作提示', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.requestHostKeyCheck.mockResolvedValue({ approved: false, reason: 'timeout' })
    await expect(connectWithJumps(host())).rejects.toThrow(/等待主机密钥确认超时/)
    expect(mocks.trustHostKey).not.toHaveBeenCalled()
  })

  it('只有未知主机放宽 readyTimeout；已信任保持 20s', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue({ fingerprint: TRUSTED_FP, algorithm: 'ssh-ed25519' })
    await connectWithJumps(host())
    expect(mocks.capturedConfigs[0].readyTimeout).toBe(20_000)

    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.requestHostKeyCheck.mockResolvedValue({ approved: true })
    await connectWithJumps(host())
    expect(mocks.capturedConfigs[0].readyTimeout).toBe(140_000)
  })

  it('signal 已 abort → 直接拒绝，不触发确认', async () => {
    reset()
    const controller = new AbortController()
    controller.abort()
    await expect(connectWithJumps(host(), { signal: controller.signal })).rejects.toThrow(/取消/)
    expect(mocks.requestHostKeyCheck).not.toHaveBeenCalled()
  })

  it('已取消连接收到迟到批准时不能再持久化信任', async () => {
    reset()
    let approve!: (decision: { approved: boolean }) => void
    mocks.requestHostKeyCheck.mockImplementation(() => new Promise((resolve) => { approve = resolve }))
    const controller = new AbortController()
    const connecting = connectWithJumps(host(), { signal: controller.signal })
    await vi.waitFor(() => expect(mocks.requestHostKeyCheck).toHaveBeenCalled())
    controller.abort()
    await expect(connecting).rejects.toThrow(/取消/)
    approve({ approved: true })
    await Promise.resolve()
    expect(mocks.trustHostKey).not.toHaveBeenCalled()
  })

  it('已被拒绝的主机自动重连直接失败：不触发确认、不建连，并带主机身份供监控停采', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.isHostKeyRejected.mockReturnValue(true)
    const err = await connectWithJumps(host()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/拒绝信任/)
    expect(mocks.requestHostKeyCheck).not.toHaveBeenCalled()
    expect(mocks.capturedConfigs).toHaveLength(0)
    expect(hostKeyRejectionOf(err)).toEqual({ host: 'example.com', port: 22 })
  })

  it('显式重试（打开终端）promptOnRejected 仍会弹确认', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.isHostKeyRejected.mockReturnValue(true)
    mocks.requestHostKeyCheck.mockResolvedValue({ approved: true })
    await connectWithJumps(host(), { promptOnRejected: true })
    expect(mocks.requestHostKeyCheck).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'example.com', port: 22, force: true })
    )
    expect(mocks.trustHostKey).toHaveBeenCalled()
  })

  it('仅本次运行批准：放行连接但不写入永久信任', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.requestHostKeyCheck.mockResolvedValue({ approved: true, remember: false })
    await connectWithJumps(host())
    expect(mocks.requestHostKeyCheck).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'example.com', port: 22 })
    )
    expect(mocks.trustHostKey).not.toHaveBeenCalled()
  })

  it('已有会话信任且指纹一致 → 直接放行，不弹确认', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.findSessionTrustedHostKey.mockReturnValue({
      fingerprint: TRUSTED_FP,
      algorithm: 'ssh-ed25519'
    })
    await connectWithJumps(host())
    expect(mocks.requestHostKeyCheck).not.toHaveBeenCalled()
    expect(mocks.capturedConfigs[0].readyTimeout).toBe(20_000)
  })

  it('会话信任指纹不一致 → 按密钥变更拒绝', async () => {
    reset()
    mocks.findTrustedHostKey.mockReturnValue(undefined)
    mocks.findSessionTrustedHostKey.mockReturnValue({
      fingerprint: 'SHA256:DIFFERENT',
      algorithm: 'ssh-ed25519'
    })
    await expect(connectWithJumps(host())).rejects.toThrow(/主机密钥已变更/)
    expect(mocks.requestHostKeyCheck).not.toHaveBeenCalled()
  })
})
