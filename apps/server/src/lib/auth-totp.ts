/** 单用户 TOTP。校验、消费、持久化之间没有 await，避免并发请求重复消费同一份凭据。 */
import { createHash, randomBytes } from 'node:crypto'
import { Secret, TOTP } from 'otpauth'
import type { TotpAction, TotpResult } from '@fizz/contracts/agent-api'
import type { AuthFactor, AuthFactorState, AuthFactorStore } from '@fizz/workspace'
import { createRateLimiter } from './rate-limit'

const id = () => randomBytes(32).toString('base64url')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const options = { issuer: 'Fizz', algorithm: 'SHA1', digits: 6, period: 30 }

function matchStep(secret: string, code: string, lastStep: number): number | null {
  if (!/^\d{6}$/.test(code)) return null
  const otp = new TOTP({ ...options, secret })
  const timestamp = Date.now()
  const delta = otp.validate({ token: code, timestamp, window: 1, afterCounter: lastStep })
  return delta === null ? null : otp.counter({ timestamp }) + delta
}

interface Pending {
  expires: number
  attempts: number
  context: string
}
interface Setup extends Pending {
  sessionId?: string
  id: string
  secret?: string
  hashes: string[]
}

type Storage = Pick<AuthFactorStore, 'read' | 'write' | 'encrypt' | 'decrypt'>

export class TotpService {
  private state: AuthFactorState
  private readonly logins = new Map<string, Pending>()
  private setup?: Setup
  /** 仅使用恢复码完成登录的那次会话可以继续换绑，服务端只保留随机会话标识。 */
  private readonly recovered = new Map<string, { expires: number; context: string }>()
  private readonly failures = createRateLimiter({ max: 10, windowMs: 60_000 })
  private readonly rotations = new Set<() => void>()

  constructor(private readonly storage: Storage) {
    this.state = storage.read()
  }

  get revision() { return this.state.revision }
  get enabled() { return !!this.state.factor }
  get remaining() { return this.state.factor?.recoveryHashes.length ?? 0 }

  /** 密码变更、桌面端重新打开远程访问都会使尚未完成的验证作废。 */
  private context(): string {
    return hash(JSON.stringify([this.revision, process.env.FIZZ_AUTH_PASS, process.env.FIZZ_JWT_SECRET]))
  }

  private save(state: AuthFactorState): void {
    this.storage.write(state)
    this.state = state
  }

  onRotation(close: () => void): () => void {
    this.rotations.add(close)
    return () => { this.rotations.delete(close) }
  }

  private rotate(factor: AuthFactor | null): void {
    this.save({ revision: id(), factor })
    this.logins.clear()
    this.recovered.clear()
    this.setup = undefined
    for (const close of this.rotations) close()
  }

  /** 仅在密码及滑块已通过后调用。 */
  startLogin(): string {
    if (!this.enabled) throw new Error('双重验证未开启')
    const now = Date.now()
    for (const [key, item] of this.logins) {
      if (item.expires <= now || this.logins.size >= 64) this.logins.delete(key)
    }
    const challenge = id()
    this.logins.set(challenge, { expires: now + 120_000, attempts: 5, context: this.context() })
    return challenge
  }

  finishLogin(challenge: string, code: string, sessionId: string): 'ok' | 'invalid' | 'expired' {
    const item = this.logins.get(challenge)
    if (!item || item.expires <= Date.now() || item.context !== this.context()) {
      this.logins.delete(challenge)
      return 'expired'
    }
    if (--item.attempts === 0) this.logins.delete(challenge)
    const before = this.remaining
    if (!this.consume(code)) return item.attempts ? 'invalid' : 'expired'
    if (this.remaining < before) {
      this.recovered.set(sessionId, { expires: Date.now() + 600_000, context: item.context })
    }
    this.logins.delete(challenge)
    return 'ok'
  }

  /** 全局单账号限速只计有效挑战或已认证的操作。恢复码是 80 位随机数，仅存摘要。 */
  consume(input: string): boolean {
    const factor = this.state.factor
    if (!factor || !this.failures.hit('account').allowed) return false
    const code = input.replace(/[\s-]/g, '').toUpperCase()
    if (/^[A-F0-9]{20}$/.test(code)) {
      const digest = hash(code)
      if (!factor.recoveryHashes.includes(digest)) return false
      const recoveryHashes = factor.recoveryHashes.filter(h => h !== digest)
      this.save({ ...this.state, factor: { ...factor, recoveryHashes } })
    } else {
      const lastStep = matchStep(this.storage.decrypt(factor.encryptedSecret), code, factor.lastStep)
      if (lastStep === null) return false
      this.save({ ...this.state, factor: { ...factor, lastStep } })
    }
    this.failures.reset()
    return true
  }

  canReplace(sessionId?: string): boolean {
    if (!sessionId) return false
    const grant = this.recovered.get(sessionId)
    return !!grant && grant.expires > Date.now() && grant.context === this.context()
  }

  /** 已重新核对登录密码。换绑时旧密钥一直有效，直到新验证器通过首次校验。 */
  begin(action: TotpAction, label: string, currentCode: string, sessionId?: string): TotpResult | null {
    if (!this.enabled && action !== 'bind') return null
    const recovering = action === 'bind' && this.canReplace(sessionId)
    if (this.enabled && !recovering && !this.consume(currentCode)) return null
    if (action === 'disable') {
      this.rotate(null)
      return { ok: true }
    }
    const otp = action === 'bind' ? new TOTP({ ...options, label, secret: new Secret({ size: 20 }) }) : null
    const codes = Array.from({ length: 10 }, () => randomBytes(10).toString('hex').toUpperCase())
    const expires = recovering && sessionId ? this.recovered.get(sessionId)!.expires : Date.now() + 600_000
    this.setup = {
      id: id(), sessionId, expires, attempts: 5, context: this.context(),
      secret: otp?.secret.base32, hashes: codes.map(hash)
    }
    return {
      id: this.setup.id, uri: otp?.toString(),
      recoveryCodes: codes.map(code => code.match(/.{5}/g)!.join('-'))
    }
  }

  confirm(draftId: string, code: string, sessionId?: string): 'ok' | 'invalid' | 'expired' {
    const draft = this.setup
    if (!draft || draft.id !== draftId || draft.sessionId !== sessionId) return 'expired'
    if (draft.expires <= Date.now() || draft.context !== this.context()) {
      this.setup = undefined
      return 'expired'
    }
    let factor = this.state.factor
    if (draft.secret) {
      const lastStep = matchStep(draft.secret, code.replace(/\s/g, ''), -1)
      if (lastStep === null) {
        if (--draft.attempts > 0) return 'invalid'
        this.setup = undefined
        return 'expired'
      }
      factor = { encryptedSecret: this.storage.encrypt(draft.secret), lastStep, recoveryHashes: [] }
    }
    if (!factor) return 'expired'
    this.rotate({ ...factor, recoveryHashes: draft.hashes })
    return 'ok'
  }
}
