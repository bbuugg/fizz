/** 防回归：真实 SDK 无网络收发，发现工具不读历史，原文读取必须有有效轮次并共享限额。 */
import { describe, expect, it, vi } from 'vitest'
import { historyMcpResponse, type HistoryTurn } from './history-server'

async function rpc(turn: HistoryTurn | undefined, method: string, params: object) {
  const response = await historyMcpResponse(new Request('http://localhost/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  }), () => turn)
  expect(response.status).toBe(200)
  return (await response.json() as { result: { tools: { name: string }[]; isError?: boolean; content: { text: string }[] } }).result
}

const read = { name: 'read_handoff_history', arguments: { action: 'read', messageId: 'a' } }
describe('内置历史 MCP', () => {
  it('无授权时可以发现工具但读不到原文', async () => {
    const list = await rpc(undefined, 'tools/list', {})
    expect(list.tools.map(t => t.name)).toEqual(['read_handoff_history'])
    expect((await rpc(undefined, 'tools/call', read)).isError).toBe(true)
  })
  it('MCP 查询工具时允许附带 after，仍按实际命中登记来源并扣一次预算', async () => {
    const turn: HistoryTurn = {
      evidence: () => [{ messageId: 'a', toolCallId: 't', toolName: 'edit', text: '修改完成' }],
      queries: 0, characters: 0, sources: []
    }
    const result = await rpc(turn, 'tools/call', { name: read.name, arguments: { action: 'tools', toolName: 'edit', after: 0 } })
    expect(result.isError).not.toBe(true)
    expect(JSON.parse(result.content[0]!.text)).toMatchObject([{ messageId: 'a', toolCallId: 't' }])
    expect(turn.queries).toBe(1)
    expect(turn.characters).toBe(result.content[0]!.text.length)
    expect(turn.sources).toEqual([{ action: 'tools', messageId: 'a' }])
  })
  it('搜索和分页使用同一份授权和预算，拒绝额外的会话选择器', async () => {
    const turn = { evidence: vi.fn(() => [{ messageId: 'a', text: '历史内容' }]), queries: 0, characters: 0, sources: [] }
    const search = await rpc(turn, 'tools/call', { name: read.name, arguments: { action: 'search', query: '历史' } })
    expect(search.content[0]?.text).toContain('历史内容')
    const first = await rpc(turn, 'tools/call', read)
    expect(JSON.parse(first.content[0]!.text)).toMatchObject({ text: '历史内容', nextOffset: null })
    expect(turn.queries).toBe(2)
    expect(turn.sources).toEqual([{ action: 'search', messageId: 'a' }, { action: 'read', messageId: 'a' }])
    expect((await rpc(turn, 'tools/call', { ...read, arguments: { ...read.arguments, conversationId: 'other' } })).isError).toBe(true)
    turn.queries = 8
    expect((await rpc(turn, 'tools/call', read)).isError).toBe(true)
    expect(turn.evidence).toHaveBeenCalledTimes(2)
  })
})
