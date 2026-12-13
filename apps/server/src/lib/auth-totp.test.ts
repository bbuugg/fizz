/** 防止未确认的换绑生效、口令和恢复码重复消费、认证设置变化后旧凭证仍有效。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOTP, URI } from 'otpauth'
import type { AuthFactorState } from '@fizz/workspace'
import { TotpService } from './auth-totp'
import { signJwt, verifyJwt } from './auth-jwt'

function createFixture() {
  let saved: AuthFactorState = { revision: '', factor: null }
  const vault = new Map<string, string>()
  const storage = {
    read: () => saved,
    write: (state: AuthFactorState) => { saved = state },
    encrypt: (secret: string) => {
      const cipher = `encrypted-${vault.size}`
      vault.set(cipher, secret)
      return cipher
    },
    decrypt: (cipher: string) => vault.get(cipher)!
  }
  const service = new TotpService(storage)
  function bind(code = '') {
    const draft = service.begin('bind', 'fizz.example', code)
    if (!draft || !('uri' in draft) || !draft.uri) throw new Error('Expected setup')
    const otp = URI.parse(draft.uri)
    if (!(otp instanceof TOTP)) throw new Error('Expected TOTP')
    return { ...draft, otp, confirm: () => service.confirm(draft.id, otp.generate()) }
  }
  return { service, storage, bind }
}

describe('TOTP', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    vi.stubEnv('FIZZ_JWT_SECRET', 'test-only')
    vi.stubEnv('FIZZ_AUTH_PASS', 'test-only')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('提供标准扫码参数，确认前不启用，持久化不包含绑定密钥和恢复码原文', () => {
    const { service, storage, bind } = createFixture()
    const draft = bind()
    expect(draft.otp).toMatchObject({ issuer: 'Fizz', label: 'fizz.example', period: 30, digits: 6, algorithm: 'SHA1' })
    expect(draft.otp.secret.bytes).toHaveLength(20)
    expect(service.confirm(draft.id, '')).toBe('invalid')
    expect(service.enabled).toBe(false)
    expect(draft.confirm()).toBe('ok')
    expect(draft.confirm()).toBe('expired')
    expect(service.remaining).toBe(10)
    expect(JSON.stringify(storage.read())).not.toContain(draft.otp.secret.base32)
    expect(JSON.stringify(storage.read())).not.toContain(draft.recoveryCodes[0].replaceAll('-', ''))
  })

  it('确认、登录、重启共用时间步记录，接受前后一个时间步', () => {
    const { service, storage, bind } = createFixture()
    const draft = bind()
    draft.confirm()
    const challenge = service.startLogin()
    expect(service.finishLogin(challenge, draft.otp.generate(), 'session')).toBe('invalid')
    vi.advanceTimersByTime(30_000)
    const code = draft.otp.generate()
    vi.advanceTimersByTime(30_000)
    expect(service.finishLogin(challenge, code, 'session')).toBe('ok')
    expect(service.finishLogin(challenge, draft.otp.generate(), 'session')).toBe('expired')
    const restored = new TotpService(storage)
    expect(restored.consume(code)).toBe(false)
    expect(restored.consume(draft.otp.generate({ timestamp: Date.now() + 30_000 }))).toBe(true)
    expect(restored.consume(draft.otp.generate())).toBe(false)
  })

  it('恢复码一次性，重新生成须确认，确认后旧码和未完成登录一起失效', () => {
    const { service, storage, bind } = createFixture()
    const draft = bind()
    draft.confirm()
    const [first, second, third] = draft.recoveryCodes
    expect(service.finishLogin(service.startLogin(), first, 'session')).toBe('ok')
    expect(new TotpService(storage).consume(first)).toBe(false)
    expect(service.remaining).toBe(9)
    const pending = service.startLogin()
    const next = service.begin('regenerate', '', second)
    if (!next || !('id' in next)) throw new Error('Expected codes')
    expect(next.uri).toBeUndefined()
    expect(service.remaining).toBe(8)
    expect(service.confirm(next.id, '')).toBe('ok')
    expect(service.finishLogin(pending, next.recoveryCodes[0], 'session')).toBe('expired')
    expect(service.consume(third)).toBe(false)
    expect(service.consume(next.recoveryCodes[0])).toBe(true)
  })

  it('最后一枚恢复码也能换绑，只有本次会话可用，不能用于关闭或重新生成', () => {
    const { service, bind } = createFixture()
    const draft = bind()
    draft.confirm()
    for (const code of draft.recoveryCodes.slice(0, 9)) expect(service.consume(code)).toBe(true)
    expect(service.finishLogin(service.startLogin(), draft.recoveryCodes[9], 'recovery')).toBe('ok')
    expect(service.remaining).toBe(0)
    expect(service.begin('bind', 'Fizz', '', 'other')).toBeNull()
    expect(service.begin('disable', '', '', 'recovery')).toBeNull()
    expect(service.begin('regenerate', '', '', 'recovery')).toBeNull()
    const next = service.begin('bind', 'Fizz', '', 'recovery')
    if (!next || !('uri' in next) || !next.uri) throw new Error('Expected setup')
    const code = URI.parse(next.uri).generate()
    expect(service.confirm(next.id, code, 'other')).toBe('expired')
    expect(service.confirm(next.id, code, 'recovery')).toBe('ok')
    expect(service.canReplace('recovery')).toBe(false)
    expect(service.remaining).toBe(10)
  })

  it('恢复登录十分钟后换绑授权失效，不能通过未完成的草稿延长', () => {
    const { service, bind } = createFixture()
    const draft = bind()
    draft.confirm()
    service.finishLogin(service.startLogin(), draft.recoveryCodes[0], 'recovery')
    vi.advanceTimersByTime(300_000)
    const next = service.begin('bind', 'Fizz', '', 'recovery')
    if (!next || !('uri' in next) || !next.uri) throw new Error('Expected setup')
    vi.advanceTimersByTime(300_000)
    expect(service.canReplace('recovery')).toBe(false)
    expect(service.confirm(next.id, URI.parse(next.uri).generate(), 'recovery')).toBe('expired')
  })

  it('绑定草稿和登录挑战均有时限，连续失败或改密后撤销挑战', () => {
    const { service, bind } = createFixture()
    const abandoned = bind()
    vi.advanceTimersByTime(600_000)
    expect(abandoned.confirm()).toBe('expired')
    const draft = bind()
    draft.confirm()
    const expired = service.startLogin()
    vi.advanceTimersByTime(120_000)
    expect(service.finishLogin(expired, draft.otp.generate(), 'session')).toBe('expired')
    const limited = service.startLogin()
    for (let i = 0; i < 4; i++) expect(service.finishLogin(limited, '', 'session')).toBe('invalid')
    expect(service.finishLogin(limited, '', 'session')).toBe('expired')
    const pending = service.startLogin()
    vi.stubEnv('FIZZ_AUTH_PASS', 'changed-for-test')
    expect(service.finishLogin(pending, draft.otp.generate(), 'session')).toBe('expired')
  })

  it('启用、换绑和关闭后，旧 JWT 在重启后也失效，未确认的新密钥不覆盖旧密钥', async () => {
    const { service, storage, bind } = createFixture()
    const close = vi.fn()
    service.onRotation(close)
    const old = await signJwt(service.revision)
    const draft = bind()
    expect(await verifyJwt(old, service)).toBeTruthy()
    draft.confirm()
    expect(await verifyJwt(old, service)).toBeNull()
    const current = await signJwt(service.revision)
    const next = bind(draft.recoveryCodes[0])
    vi.advanceTimersByTime(30_000)
    expect(service.consume(draft.otp.generate())).toBe(true)
    expect(next.confirm()).toBe('ok')
    expect(await verifyJwt(current, service)).toBeNull()
    expect(service.begin('disable', '', draft.recoveryCodes[1])).toBeNull()
    expect(service.begin('disable', '', next.recoveryCodes[0])).toEqual({ ok: true })
    expect(service.enabled).toBe(false)
    expect(close).toHaveBeenCalledTimes(3)
    expect(await verifyJwt(old, new TotpService(storage))).toBeNull()
  })
})
