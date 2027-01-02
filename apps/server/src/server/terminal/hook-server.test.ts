/** 钉住终端 hook 回调专用端口：被占自动后延、登记基址、请求鉴权与事件落地。 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalAgentStatus } from '@fizz/workspace/terminal-agent'

const mocks = vi.hoisted(() => ({
  tokens: new Map<string, string>(),
  meta: new Map<string, Record<string, unknown>>(),
  statuses: new Map<string, TerminalAgentStatus>(),
  markDirty: vi.fn()
}))

vi.mock('../state', () => ({
  terminalHookTokens: mocks.tokens,
  terminalHookMeta: mocks.meta,
  terminalAgentStatuses: mocks.statuses,
  markDirty: mocks.markDirty
}))

import { appLog } from '@fizz/workspace'
import {
  getTerminalHookBaseUrl,
  getTerminalAgentStatus,
  registerTerminalIdentity,
  setTerminalHookBaseUrl
} from './agent-status'
import {
  getTerminalHookServerPort,
  startTerminalHookServer,
  stopTerminalHookServer
} from './hook-server'

const blockers: Server[] = []

async function occupyPort(): Promise<number> {
  const server = createServer()
  blockers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

describe('terminal hook server', () => {
  let previousPublicPort: string | undefined
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mocks.tokens.clear()
    mocks.meta.clear()
    mocks.statuses.clear()
    mocks.markDirty.mockClear()
    setTerminalHookBaseUrl(null)
    appLog.clear()
    previousPublicPort = process.env.FIZZ_PUBLIC_HTTP_PORT
    delete process.env.FIZZ_PUBLIC_HTTP_PORT
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterEach(async () => {
    await stopTerminalHookServer()
    await Promise.all(
      blockers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve())
          })
      )
    )
    setTerminalHookBaseUrl(null)
    logSpy.mockRestore()
    if (previousPublicPort === undefined) delete process.env.FIZZ_PUBLIC_HTTP_PORT
    else process.env.FIZZ_PUBLIC_HTTP_PORT = previousPublicPort
  })

  it('基准端口被占用时自动后延，并把实际端口登记为 hook 回调基址', async () => {
    const occupied = await occupyPort()
    const hook = await startTerminalHookServer({ basePort: occupied, attempts: 5 })
    expect(hook.port).toBeGreaterThan(occupied)
    expect(hook.port).toBeLessThanOrEqual(occupied + 5)
    expect(getTerminalHookServerPort()).toBe(hook.port)
    expect(getTerminalHookBaseUrl()).toBe(`http://127.0.0.1:${hook.port}`)
    // 地址打到控制台（日志页由 appLog 记录）
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining(`http://127.0.0.1:${hook.port}`))
    expect(appLog.list().some((entry) => entry.scope === 'terminal' && entry.message.includes(`http://127.0.0.1:${hook.port}`))).toBe(true)
    // 重复启动幂等
    expect(await startTerminalHookServer({ basePort: occupied, attempts: 5 })).toBe(hook)
  })

  it('跳过配置的公网入口端口（容器型项目用），不与其抢端口', async () => {
    const occupied = await occupyPort()
    process.env.FIZZ_PUBLIC_HTTP_PORT = String(occupied + 1)
    const hook = await startTerminalHookServer({ basePort: occupied, attempts: 5 })
    expect(hook.port).toBe(occupied + 2)
  })

  it('按登记的端口签发 FIZZ_AGENT_HOOK_URL，POST 回调能更新终端状态并校验 token', async () => {
    const hook = await startTerminalHookServer({ basePort: 0, attempts: 1 })
    const env = registerTerminalIdentity({
      terminalId: 'term-hook-srv',
      workspaceId: 'w1',
      agentId: 'claude',
      agentName: 'Claude Code',
      launchedAgent: true
    })
    expect(env.FIZZ_AGENT_HOOK_URL).toBe(
      `http://127.0.0.1:${hook.port}/api/agent-hooks/term-hook-srv`
    )

    const ok = await fetch(env.FIZZ_AGENT_HOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fizz-hook-token': env.FIZZ_AGENT_HOOK_TOKEN },
      body: JSON.stringify({ event: 'done', message: '写好了' })
    })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ ok: true })
    expect(getTerminalAgentStatus('term-hook-srv')).toMatchObject({
      state: 'done',
      message: '写好了'
    })
    // 回调数据记进应用日志（日志页「终端」Tab）：正文含 agent / 事件 / 落定状态，detail 含载荷
    const logged = appLog.list().find((entry) => entry.message.startsWith('agent hook：'))
    expect(logged).toMatchObject({ scope: 'terminal', level: 'info' })
    expect(logged?.message).toContain('Claude Code')
    expect(logged?.message).toContain('done')
    expect(logged?.detail).toContain('term-hook-srv')
    expect(logged?.detail).toContain('写好了')

    const denied = await fetch(env.FIZZ_AGENT_HOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fizz-hook-token': 'wrong' },
      body: JSON.stringify({ event: 'done' })
    })
    expect(denied.status).toBe(401)
    expect(
      appLog.list().some((entry) => entry.level === 'warn' && entry.message.includes('鉴权失败'))
    ).toBe(true)

    const badBody = await fetch(env.FIZZ_AGENT_HOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fizz-hook-token': env.FIZZ_AGENT_HOOK_TOKEN },
      body: 'not-json'
    })
    expect(badBody.status).toBe(400)
  })

  it('关闭后注销基址并停止接受回调', async () => {
    const hook = await startTerminalHookServer({ basePort: 0, attempts: 1 })
    const env = registerTerminalIdentity({ terminalId: 'term-hook-off', agentId: 'codebuddy' })
    await stopTerminalHookServer()
    expect(getTerminalHookServerPort()).toBeNull()
    expect(getTerminalHookBaseUrl()).not.toContain(`:${hook.port}`)
    await expect(
      fetch(env.FIZZ_AGENT_HOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-fizz-hook-token': env.FIZZ_AGENT_HOOK_TOKEN },
        body: JSON.stringify({ event: 'done' })
      })
    ).rejects.toThrow()
  })
})
