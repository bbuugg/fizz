/**
 * 防回归：出站代理的分派逻辑必须是「回环 / 绕过清单直连、其它走代理」，
 * 且 HTTP(S) 与 SOCKS5 各自走对应的 Dispatcher 工厂；关闭时只关代理连接池，不关全局直连池。
 *
 * 全程用假 Dispatcher，不起网络、不改全局 dispatcher。
 */
import { describe, expect, it, vi } from 'vitest'
import type { Dispatcher } from 'undici'
import type { ResolvedProxy } from '@fizz/workspace/proxy'
import { BypassDispatcher, createProxyDispatcher } from './outbound-proxy'

function fakeDispatcher() {
  return {
    dispatch: vi.fn((_opts: unknown, _handler: unknown) => true),
    close: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined)
  }
}

type Fake = ReturnType<typeof fakeDispatcher>
const asDispatcher = (fake: Fake): Dispatcher => fake as unknown as Dispatcher
type DispatchArgs = Parameters<Dispatcher['dispatch']>
const optsOf = (origin: string): DispatchArgs[0] =>
  ({ origin, path: '/v1/models', method: 'GET' }) as unknown as DispatchArgs[0]
const handler = (() => undefined) as unknown as DispatchArgs[1]

describe('BypassDispatcher', () => {
  it('绕过清单内的目标走直连，其余走代理；关闭时只关代理', async () => {
    const proxy = fakeDispatcher()
    const direct = fakeDispatcher()
    const bypass = (hostname: string) => hostname === '127.0.0.1' || hostname.endsWith('corp.local')
    const dispatcher = new BypassDispatcher(asDispatcher(proxy), asDispatcher(direct), bypass)

    dispatcher.dispatch(optsOf('http://127.0.0.1:8080/x'), handler)
    dispatcher.dispatch(optsOf('https://api.corp.local/v1'), handler)
    dispatcher.dispatch(optsOf('https://api.openai.com/v1'), handler)

    expect(direct.dispatch).toHaveBeenCalledTimes(2)
    expect(proxy.dispatch).toHaveBeenCalledTimes(1)
    expect(proxy.dispatch.mock.calls[0]?.[0]).toMatchObject({ origin: 'https://api.openai.com/v1' })

    await dispatcher.close()
    expect(proxy.close).toHaveBeenCalledTimes(1)
    expect(direct.close).not.toHaveBeenCalled()
  })
})

describe('createProxyDispatcher', () => {
  const base: ResolvedProxy = {
    protocol: 'http',
    hostname: '127.0.0.1',
    port: 7890,
    server: 'http://127.0.0.1:7890',
    username: '',
    password: '',
    bypass: ['localhost']
  }

  it('按协议选择 HTTP / SOCKS 工厂，并把解密后的配置原样传入', () => {
    const httpFake = fakeDispatcher()
    const socksFake = fakeDispatcher()
    const factories = {
      http: vi.fn(() => asDispatcher(httpFake)),
      socks: vi.fn(() => asDispatcher(socksFake))
    }

    expect(createProxyDispatcher(base, factories)).toBe(asDispatcher(httpFake))
    const socks: ResolvedProxy = { ...base, protocol: 'socks5', server: 'socks5://127.0.0.1:1080', port: 1080 }
    expect(createProxyDispatcher(socks, factories)).toBe(asDispatcher(socksFake))
    expect(factories.http).toHaveBeenCalledWith(base)
    expect(factories.socks).toHaveBeenCalledWith(socks)
  })
})
