/** 防回归：标题 / Git 单次补全必须持有 runtime 租约到请求结束，成功、失败和取消都要释放。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { completePiText } from './pi-completion'

const mocks = vi.hoisted(() => ({
  release: vi.fn(), complete: vi.fn(), transport: vi.fn()
}))
vi.mock('./pi-runtime', () => ({ acquirePiRuntime: async () => ({
  runtime: { completeSimple: mocks.complete }, release: mocks.release
}) }))
vi.mock('./pi-transport', () => ({ piTransport: mocks.transport }))
vi.mock('./resolve-model', () => ({ debugHttpFetch: vi.fn() }))

const input = { model: { kind: 'openai', model: 'm' } as AiModelConfig,
  system: 'system', prompt: 'prompt', maxOutputTokens: 50 }
const response = { stopReason: 'stop', content: [{ type: 'text', text: 'title' }], usage: { output: 2 } }
beforeEach(() => {
  mocks.release.mockClear()
  mocks.complete.mockReset().mockResolvedValue(response)
  mocks.transport.mockReset().mockResolvedValue({ model: { id: 'm' } })
})

describe('Pi completion runtime lease', () => {
  it('请求未完成时不释放，成功后释放一次并返回原生结果', async () => {
    let resolve!: (value: typeof response) => void
    mocks.complete.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const pending = completePiText(input)
    await vi.waitFor(() => expect(mocks.complete).toHaveBeenCalledOnce())
    expect(mocks.release).not.toHaveBeenCalled()
    resolve(response)
    expect(await pending).toEqual({ text: 'title', finishReason: 'stop', usage: { outputTokens: 2 } })
    expect(mocks.release).toHaveBeenCalledOnce()
  })

  it('准备 transport 失败也释放租约', async () => {
    mocks.transport.mockRejectedValueOnce(new Error('invalid model'))
    await expect(completePiText(input)).rejects.toThrow('invalid model')
    expect(mocks.complete).not.toHaveBeenCalled()
    expect(mocks.release).toHaveBeenCalledOnce()
  })

  it('模型请求抛错时释放租约', async () => {
    mocks.complete.mockRejectedValueOnce(new Error('network failure'))
    await expect(completePiText(input)).rejects.toThrow('network failure')
    expect(mocks.release).toHaveBeenCalledOnce()
  })

  it('原生请求取消时释放租约并保留错误语义', async () => {
    mocks.complete.mockResolvedValueOnce({ ...response, stopReason: 'aborted', errorMessage: 'cancelled' })
    await expect(completePiText(input)).rejects.toThrow('cancelled')
    expect(mocks.release).toHaveBeenCalledOnce()
  })
})
