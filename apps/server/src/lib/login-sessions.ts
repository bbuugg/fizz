import { createHmac, timingSafeEqual } from 'node:crypto'
import type { LoginSession, LoginSessionsResult, RevokeLoginInput } from '@fizz/contracts/agent-api'
import type { LoginSessionStore } from '@fizz/workspace'
import { signJwt, tokenTtlSec, verifyJwt } from './auth-jwt'
import { clientIpOf } from './rate-limit'

/** 手机本机引擎由原生宿主用一次性随机 token 自动连接，不经过密码 / TOTP / 会话过期。 */
const LOCAL_RUNTIME_SESSION = 'local-runtime'
function localRuntimeToken(): string {
  return process.env.FIZZ_LOCAL_RUNTIME_TOKEN ?? ''
}
function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function clientName(ua: string) {
  const platform = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' :
    /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
  const browser = /; wv\)/.test(ua) ? 'WebView' : /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' :
    /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Web'
  return [browser, platform].filter(Boolean).join(' · ')
}

/** 仅已登记的登录可访问。撤销先同步提交，再断开该登录的所有订阅。 */
export class LoginSessions {
  private context?: string
  private rows = new Map<string, LoginSession>()
  private connections = new Map<string, Set<() => void>>()
  private timer?: NodeJS.Timeout
  private dirty = false

  constructor(private storage: Pick<LoginSessionStore, 'read' | 'write'>, private factor: { readonly revision: string }) {}

  // 桌面远程访问可能在服务初始化后才启用。密码或验证器变化时，磁盘中的旧记录也不能再用。
  sync() {
    const context = createHmac('sha256', process.env.FIZZ_JWT_SECRET ?? '')
      .update(JSON.stringify([this.factor.revision, process.env.FIZZ_AUTH_PASS])).digest('hex')
    if (context === this.context) return
    const saved = this.context === undefined ? this.storage.read(context) : []
    this.context = context
    this.dirty = false
    this.replace(saved.filter(row => row.expiresAt > Date.now()))
  }

  private replace(rows: LoginSession[]) {
    this.rows = new Map(rows.map(row => [row.id, row]))
    for (const [id, callbacks] of this.connections) {
      if (this.rows.has(id) || id === LOCAL_RUNTIME_SESSION) continue
      this.connections.delete(id)
      for (const close of callbacks) close()
    }
    clearTimeout(this.timer)
    if (!rows.length) return
    const next = rows.reduce((at, row) => Math.min(at, row.expiresAt), Date.now() + 60_000)
    this.timer = setTimeout(() => {
      this.sync()
      const live = [...this.rows.values()].filter(row => row.expiresAt > Date.now())
      this.dirty ||= live.length !== this.rows.size
      this.replace(live)
      if (this.dirty) {
        try { this.save(live) } catch { console.error('Failed to persist login activity') }
      }
    }, Math.max(0, next - Date.now()))
    this.timer.unref()
  }

  private save(rows: LoginSession[]) {
    this.storage.write(this.context!, rows)
    this.dirty = false
  }

  async issue(request: Request, id = crypto.randomUUID()) {
    this.sync()
    const createdAt = Date.now()
    const now = Math.floor(createdAt / 1000)
    const row = { id, client: clientName(request.headers.get('user-agent') ?? ''), ip: clientIpOf(request),
      createdAt, lastActiveAt: createdAt, expiresAt: (now + tokenTtlSec()) * 1000 }
    // 签名是异步的，先登记，避免等待期间发生的全端退出被迟到的签名覆盖。
    const rows = [...this.rows.values(), row]
    this.save(rows)
    this.replace(rows)
    return signJwt(this.factor.revision, id, now)
  }

  async verify(token: string) {
    const local = localRuntimeToken()
    if (local && sameToken(token, local)) return LOCAL_RUNTIME_SESSION
    const claims = await verifyJwt(token, this.factor)
    if (!claims?.jti) return null
    this.sync()
    const row = this.rows.get(claims.jti)
    if (!row || row.expiresAt !== claims.exp * 1000 || row.expiresAt <= Date.now()) return null
    this.touch(row.id)
    return row.id
  }

  touch(id: string) {
    const row = this.rows.get(id)
    if (!row) return
    row.lastActiveAt = Date.now()
    this.dirty = true
  }

  active(id: string) {
    if (id === LOCAL_RUNTIME_SESSION) return !!localRuntimeToken()
    this.sync()
    return (this.rows.get(id)?.expiresAt ?? 0) > Date.now()
  }

  watch(id: string, close: () => void) {
    if (!this.active(id)) {
      close()
      return () => {}
    }
    const callbacks = this.connections.get(id) ?? new Set()
    this.connections.set(id, callbacks)
    callbacks.add(close)
    return () => {
      callbacks.delete(close)
      if (!callbacks.size) this.connections.delete(id)
    }
  }

  list(current?: string): LoginSessionsResult {
    this.sync()
    const sessions = [...this.rows.values()].filter(row => row.expiresAt > Date.now())
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
    return { current, sessions }
  }

  revoke(input: RevokeLoginInput, current?: string) {
    const { sessions } = this.list(current)
    const keep = sessions.filter(row => {
      switch (input.action) {
        case 'one': return row.id !== input.id
        case 'others': return row.id === current
        case 'current': return row.id !== current
        case 'all': return false
      }
    })
    this.save(keep)
    this.replace(keep)
    return this.list(current)
  }
}
