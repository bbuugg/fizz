/** 防回归：通用内置 MCP 服务器能真实完成 initialize / tools/list / tools/call，错误以 isError 回传；原始 JSON Schema 与 image 内容块原样透传。 */
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { hostedMcpResponse, type HostedMcpTool } from './hosted-server'

const tools: Record<string, HostedMcpTool> = {
  echo: {
    description: 'Echo text',
    inputSchema: z.object({ text: z.string() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    execute: (raw) => `echo:${(raw as { text: string }).text}`
  },
  fail: {
    description: 'Always throws',
    inputSchema: z.object({}),
    execute: () => { throw new Error('expected failure') }
  },
  shot: {
    description: 'Raw JSON schema + image',
    inputSchema: {
      type: 'object',
      properties: { target: { type: 'string' } },
      required: ['target'],
      additionalProperties: false
    },
    execute: () => ({
      content: [
        { type: 'text', text: 'Saved to shot.png' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' }
      ]
    })
  }
}

async function rpc(method: string, params: object) {
  const response = await hostedMcpResponse(new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  }), { name: 'test-mcp', version: '1.0.0', tools })
  expect(response.status).toBe(200)
  return (await response.json() as { result: {
    tools?: {
      name: string
      annotations?: { readOnlyHint?: boolean }
      inputSchema?: Record<string, unknown>
    }[]
    isError?: boolean
    content?: ({ type: string; text?: string; data?: string; mimeType?: string })[]
  } }).result
}

describe('通用内置 MCP 服务器', () => {
  it('工具清单保留 schema 与注解，调用结果原样返回', async () => {
    const list = await rpc('tools/list', {})
    expect(list.tools?.map((tool) => tool.name).sort()).toEqual(['echo', 'fail', 'shot'])
    expect(list.tools?.find((tool) => tool.name === 'echo')?.annotations?.readOnlyHint).toBe(true)
    const called = await rpc('tools/call', { name: 'echo', arguments: { text: '你好' } })
    expect(called.isError).toBeUndefined()
    expect(called.content?.[0]?.text).toBe('echo:你好')
  })

  it('工具异常返回 MCP isError 文本，不从 handler 抛出', async () => {
    const failed = await rpc('tools/call', { name: 'fail', arguments: {} })
    expect(failed.isError).toBe(true)
    expect(failed.content?.[0]?.text).toBe('expected failure')
  })

  it('原始 JSON Schema 不经过 Zod 转译，image 内容块透传', async () => {
    const list = await rpc('tools/list', {})
    const schema = list.tools?.find((tool) => tool.name === 'shot')?.inputSchema
    expect(schema).toMatchObject({
      type: 'object',
      required: ['target'],
      additionalProperties: false
    })
    const called = await rpc('tools/call', { name: 'shot', arguments: { target: 'page' } })
    expect(called.isError).toBeUndefined()
    expect(called.content?.[0]).toEqual({ type: 'text', text: 'Saved to shot.png' })
    expect(called.content?.[1]).toEqual({ type: 'image', data: 'AAAA', mimeType: 'image/png' })
  })

  it('未知工具返回 isError 而不是抛错', async () => {
    const missing = await rpc('tools/call', { name: 'nope', arguments: {} })
    expect(missing.isError).toBe(true)
    expect(missing.content?.[0]?.text).toBe('Unknown tool: nope')
  })

  it('工具执行收到请求中止信号，连接断开时等待中的调用立刻收场', async () => {
    const controller = new AbortController()
    let received: AbortSignal | undefined
    let aborted = false
    const slowTool: HostedMcpTool = {
      description: 'Wait until aborted',
      inputSchema: z.object({}),
      execute: (_input, options) => {
        received = options?.abortSignal
        return new Promise<string>((resolve) => {
          if (!received) {
            resolve('missing signal')
            return
          }
          received.addEventListener(
            'abort',
            () => {
              aborted = true
              resolve('stopped')
            },
            { once: true }
          )
        })
      }
    }
    const pending = hostedMcpResponse(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'slow', arguments: {} }
        }),
        signal: controller.signal
      }),
      { name: 'test-mcp', version: '1.0.0', tools: { slow: slowTool } }
    )
    await vi.waitFor(() => expect(received).toBeInstanceOf(AbortSignal))
    controller.abort()
    const response = await pending
    expect(response.status).toBe(200)
    const body = await response.json() as { result?: { content?: Array<{ text?: string }> } }
    expect(aborted).toBe(true)
    expect(body.result?.content?.[0]?.text).toBe('stopped')
  })

  it('initialize 响应透传 MCP instructions', async () => {
    const response = await hostedMcpResponse(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } }
      })
    }), { name: 'workers', version: '1.0.0', instructions: '协作规则', tools })
    expect(response.status).toBe(200)
    const body = await response.json() as { result: { instructions?: string } }
    expect(body.result.instructions).toBe('协作规则')
  })

  it('AI SDK 转出的 JSON Schema 带不可枚举 ~standard 时原样透传，不误走 Zod 转译', async () => {
    // 回归：fizz-workers 的 inputSchema 由 `asSchema(...).jsonSchema` 生成，对象上挂着
    // 不可枚举的 `~standard`；曾被 `isZodSchema` 误判成 Zod schema 交给 `toJSONSchema`，
    // 导致 tools/list 抛 -32603（Cannot read properties of undefined (reading 'def')），
    // CodeBuddy 等外部 ACP Agent 因此拿不到任何 worker_* 工具。
    const rawSchema: Record<string, unknown> = {
      type: 'object',
      properties: { taskId: { type: 'string' } },
      required: ['taskId'],
      additionalProperties: false
    }
    Object.defineProperty(rawSchema, '~standard', {
      value: { validate: () => undefined, vendor: 'zod', version: 1 },
      enumerable: false
    })
    const response = await hostedMcpResponse(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    }), {
      name: 'workers-like',
      version: '1.0.0',
      tools: {
        worker_like: {
          description: 'Raw JSON schema from AI SDK',
          inputSchema: rawSchema,
          execute: async () => 'ok'
        }
      }
    })
    expect(response.status).toBe(200)
    const payload = await response.json() as {
      error?: { code: number; message: string }
      result?: { tools?: { name: string; inputSchema?: Record<string, unknown> }[] }
    }
    expect(payload.error).toBeUndefined()
    expect(payload.result?.tools?.[0]?.inputSchema).toEqual(rawSchema)
  })
})
