/** 防回归：只有已选且确实未授权的 OAuth server 才出现在输入框上方提示里。 */
import { describe, expect, it } from 'vitest'
import type { McpServerView } from '@fizz/mcp/types'
import { selectedMcpServersNeedingAuth } from './mcp-auth'

const server = (overrides: Partial<McpServerView>): McpServerView => ({
  id: 's1',
  name: 's1',
  transport: 'http',
  url: 'https://example.com/mcp',
  ...overrides
})

describe('selectedMcpServersNeedingAuth', () => {
  it('只挑已选且未授权的 OAuth server，保留选择顺序', () => {
    const servers = [
      server({ id: 'stdio', name: 'stdio', transport: 'stdio', command: 'npx' }),
      server({ id: 'none', name: 'none', auth: 'none' }),
      server({ id: 'pending', name: 'pending', auth: 'oauth', oauth: { authorized: false } }),
      server({
        id: 'expired',
        name: 'expired',
        auth: 'oauth',
        oauth: { authorized: false, needsReauth: true }
      }),
      server({ id: 'ok', name: 'ok', auth: 'oauth', oauth: { authorized: true } }),
      server({ id: 'unselected', name: 'unselected', auth: 'oauth', oauth: { authorized: false } })
    ]
    expect(
      selectedMcpServersNeedingAuth(servers, ['expired', 'none', 'ok', 'pending', 'missing']).map(
        (item) => item.id
      )
    ).toEqual(['expired', 'pending'])
  })
})
