/** 防回归：ACP 与内置会话采用同一 MCP 选择语义，并保留服务端凭据及旧配置兼容性。 */
import { describe, expect, it } from 'vitest'
import type { McpServerConfig } from '@fizz/mcp/types'
import { acpMcpServers, readableAcpHistory } from './acp-mcp'

it('仅开放本轮前的历史，拒绝目标变更、同 ID 编辑、回滚、删除和晚到的请求', () => {
  const old = { id: 'old', role: 'user' as const, parts: [], createdAt: 1 }
  const user = { ...old, id: 'new' }
  const prior = { id: 'c', workspaceId: 'w', messages: [old] }
  const live = { ...prior, backend: 'acp' as const, configId: 'a', acpSessionId: 's', unifiedTimeline: true as const, messages: [old, user] }
  const read = (state: typeof live | undefined) => readableAcpHistory(state, prior, user, 'a', 's')
  expect(read(live)).toEqual([old])
  expect(read(undefined)).toBeUndefined()
  for (const patch of [{ id: 'other' }, { workspaceId: 'other' }, { configId: 'other' }, { acpSessionId: 'other' },
    { messages: [{ ...old }, user] }, { messages: [user] }, { messages: [old, user, user] }]) {
    expect(read({ ...live, ...patch })).toBeUndefined()
  }
})

const servers: McpServerConfig[] = [
  { id: 'local', name: 'docs', command: ' npx ', args: ['-y', 'docs-mcp'], env: { KEY: 'secret', EMPTY: '' } },
  { id: 'web', name: 'web', transport: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer secret' } },
  { id: 'legacy', name: 'legacy', transport: 'sse', url: 'https://example.com/sse' },
]

describe('acpMcpServers', () => {
  it('未选择、显式空选择、已删除 id 均不接入任何 MCP', () => {
    expect(acpMcpServers(servers)).toEqual([])
    expect(acpMcpServers(servers, [])).toEqual([])
    expect(acpMcpServers(servers, ['deleted'])).toEqual([])
  })

  it('只转换选中的服务，兼容缺省 stdio，保留参数和凭据且去重', () => {
    expect(acpMcpServers(servers, ['local', 'web', 'local', 'deleted'])).toEqual([
      { type: 'stdio', name: 'docs', command: 'npx', args: ['-y', 'docs-mcp'], env: [{ name: 'KEY', value: 'secret' }, { name: 'EMPTY', value: '' }] },
      { type: 'http', name: 'web', url: 'https://example.com/mcp', headers: [{ name: 'Authorization', value: 'Bearer secret' }] },
    ])
    expect(servers[0]?.command).toBe(' npx ')
  })

  it('SSE 保留传输类型，缺省参数/环境/请求头转换为空数组', () => {
    expect(acpMcpServers(servers, ['legacy'])).toEqual([
      { type: 'sse', name: 'legacy', url: 'https://example.com/sse', headers: [] },
    ])
    expect(acpMcpServers([{ id: 'x', name: 'x', command: 'mcp' }], ['x'])).toEqual([
      { type: 'stdio', name: 'x', command: 'mcp', args: [], env: [] },
    ])
  })

  it('不把缺命令或 URL 的无效配置发给外部 Agent', () => {
    expect(acpMcpServers([
      { id: 'a', name: 'a', command: ' ' },
      { id: 'b', name: 'b', transport: 'http' },
    ], ['a', 'b'])).toEqual([])
  })

  it('OAuth MCP 只在服务端持有凭据，不发给外部 Agent', () => {
    expect(acpMcpServers([
      { id: 'oauth', name: 'oauth', transport: 'http', url: 'https://example.com/mcp', auth: 'oauth' },
    ], ['oauth'])).toEqual([])
  })
})
