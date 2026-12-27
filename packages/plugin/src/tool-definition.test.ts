/** 防回归：原生 JSON Schema 不丢作者侧默认值、转换与细化校验；校验失败不能执行副作用。 */
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineTool } from './tool-definition'

const options = { toolCallId: 'call', messages: [] }

describe('Pi 工具声明', () => {
  it('输出普通输入 JSON Schema，执行前保留默认值与转换', async () => {
    const execute = vi.fn((input: { name: string; count: number }) => input)
    const tool = defineTool({ parameters: z.object({
      name: z.string().transform(value => value.trim()), count: z.number().default(2)
    }), execute })
    expect(tool.parameters).toMatchObject({ type: 'object', properties: { name: { type: 'string' }, count: { default: 2 } } })
    const result = await tool.execute!({ name: ' test ' } as never, options)
    expect(result).toEqual({ name: 'test', count: 2 })
    expect(execute).toHaveBeenCalledWith({ name: 'test', count: 2 }, options)
  })

  it('JSON Schema 表达不了的细化仍在执行副作用前拒绝', async () => {
    const execute = vi.fn()
    const tool = defineTool({ parameters: z.object({ count: z.number().refine(n => n % 2 === 0, 'must be even') }), execute })
    await expect(tool.execute!({ count: 3 }, options)).rejects.toThrow('must be even')
    expect(execute).not.toHaveBeenCalled()
  })

  it('不把 JSON Schema 包成另一种 SDK 协议', () => {
    const parameters = { type: 'object', properties: {} }
    const execute = vi.fn()
    const tool = defineTool({ parameters, execute })
    expect(tool.parameters).toBe(parameters)
    expect(tool.execute).toBe(execute)
  })
})
