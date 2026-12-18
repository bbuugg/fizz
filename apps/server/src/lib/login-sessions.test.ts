/** 防止撤销后重启恢复旧登录、误断其他设备或只拦截新请求而保留长连接。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoginSession } from '@fizz/contracts/agent-api'
import { LoginSessions } from './login-sessions'
import { setClientIp } from './rate-limit'
import { signJwt } from './auth-jwt'
import { configureAuthSecurity } from './auth-security'

function fixture() {
  let snapshot = { context: '', sessions: [] as LoginSession[] }
  const storage = {
    read: (context: string) => context === snapshot.context ? structuredClone(snapshot.sessions) : [],
    write: (context: string, sessions: LoginSession[]) => { snapshot = structuredClone({ context, sessions }) }
  }
  const factor = { revision: 'initial' }
  const start = () => new LoginSessions(storage, factor)
  const request = new Request('https://example.org/', { headers: { 'user-agent': 'Windows Chrome/135' } })
  setClientIp(request, '192.0.2.1')
  return { service: start(), start, request, factor, storage }
}

describe('login sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_800_000_000_000)
    vi.stubEnv('FIZZ_JWT_SECRET', 'test-only')
    vi.stubEnv('FIZZ_AUTH_PASS', 'test-only')
    configureAuthSecurity({ 'fizz.web.tokenTtl': '2' })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); configureAuthSecurity() })

  it('persists only registered logins and revokes one across restarts', async () => {
    const { service, start, request, factor } = fixture()
    const first = await service.issue(request)
    const second = await service.issue(request)
    const id = (await service.verify(first))!
    const close = vi.fn()
    const other = vi.fn()
    service.watch(id, close)
    service.watch((await service.verify(second))!, other)
    expect(service.list().sessions[0]).toMatchObject({ client: 'Chrome · Windows', ip: '192.0.2.1' })
    service.revoke({ action: 'one', id })
    expect(close).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
    const restored = start()
    expect(await restored.verify(first)).toBeNull()
    expect(await restored.verify(second)).toBeTruthy()
    expect(await restored.verify(await signJwt(factor.revision))).toBeNull()
  })

  it('keeps only the requesting login, then signs out that login', async () => {
    const { service, request } = fixture()
    const id = (await service.verify(await service.issue(request)))!
    await service.issue(request)
    expect(service.revoke({ action: 'others' }, id).sessions.map(row => row.id)).toEqual([id])
    expect(service.revoke({ action: 'current' }, id).sessions).toEqual([])
  })

  it.each(['password', 'factor', 'all'])('disconnects all sessions after %s', async mode => {
    const { service, request, start, factor } = fixture()
    const token = await service.issue(request)
    const close = vi.fn()
    service.watch((await service.verify(token))!, close)
    await service.issue(request)
    if (mode === 'password') vi.stubEnv('FIZZ_AUTH_PASS', 'changed')
    if (mode === 'factor') factor.revision = 'changed'
    if (mode === 'all') service.revoke({ action: 'all' })
    service.sync()
    expect(close).toHaveBeenCalledOnce()
    expect(start().list().sessions).toEqual([])
    expect(await service.verify(token)).toBeNull()
  })

  it('accepts only the native local-runtime token without a persisted session', async () => {
    vi.stubEnv('FIZZ_LOCAL_RUNTIME_TOKEN', 'native-random-token')
    const { service } = fixture()
    const id = (await service.verify('native-random-token'))!
    expect(id).toBeTruthy()
    expect(service.active(id)).toBe(true)
    expect(await service.verify('wrong-token')).toBeNull()
    expect(await service.verify(await signJwt('initial'))).toBeNull()
    const close = vi.fn()
    service.watch(id, close)
    service.revoke({ action: 'all' })
    service.sync()
    expect(close).not.toHaveBeenCalled()
    expect(await service.verify('native-random-token')).toBe(id)
  })

  it('expires idle connections without another request and releases detached listeners', async () => {
    const { service, request } = fixture()
    const token = await service.issue(request)
    const id = (await service.verify(token))!
    const close = vi.fn()
    const detached = vi.fn()
    service.watch(id, close)
    service.watch(id, detached)()
    vi.advanceTimersByTime(119999)
    service.touch(id)
    expect(service.list().sessions[0].lastActiveAt).toBe(Date.now())
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(close).toHaveBeenCalledOnce()
    expect(detached).not.toHaveBeenCalled()
    expect(await service.verify(token)).toBeNull()
  })
})
