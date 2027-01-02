/** 防回归：LRU 淘汰不能 dispose 仍被对话、摘要或单次补全持有的 Pi runtime。只 mock runtime，不启动模型请求。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { disposeSharedPiRuntimes, acquirePiRuntime } from './pi-runtime'

const { create } = vi.hoisted(() => ({ create: vi.fn(async () => ({ dispose: vi.fn() })) }))
vi.mock('@earendil-works/pi-coding-agent', () => ({ ModelRuntime: { create } }))

const model = (id: string) => ({ id, kind: 'openai-compatible', model: 'model' }) as AiModelConfig
afterEach(async () => { await disposeSharedPiRuntimes(); create.mockClear() })

describe('shared Pi runtime lifetime', () => {
  it('超过八个配置时不释放仍被持有的首个 runtime', async () => {
    const active = await acquirePiRuntime(model('active'))
    for (let i = 0; i < 8; i++) (await acquirePiRuntime(model(`other-${i}`))).release()
    expect(active.runtime.dispose).not.toHaveBeenCalled()
    active.release()
  })

  it('同配置共享但独立计数，最后一个租约释放后才可淘汰，重复 release 无效', async () => {
    const first = await acquirePiRuntime(model('same'))
    const second = await acquirePiRuntime(model('same'))
    expect(first.runtime).toBe(second.runtime)
    expect(create).toHaveBeenCalledOnce()
    first.release()
    first.release()
    for (let i = 0; i < 8; i++) await acquirePiRuntime(model(`busy-${i}`))
    expect(first.runtime.dispose).not.toHaveBeenCalled()
    second.release()
    await Promise.resolve()
    expect(first.runtime.dispose).toHaveBeenCalledOnce()
  })

  it('只保留八个缓存项，空闲时按 LRU 淘汰并重新创建', async () => {
    const first = await acquirePiRuntime(model('old'))
    first.release()
    for (let i = 0; i < 8; i++) (await acquirePiRuntime(model(`new-${i}`))).release()
    expect(first.runtime.dispose).toHaveBeenCalledOnce()
    const replacement = await acquirePiRuntime(model('old'))
    expect(replacement.runtime).not.toBe(first.runtime)
    replacement.release()
  })

  it('创建尚未完成的活跃项不被淘汰，并发等待同一次创建', async () => {
    const runtime = { dispose: vi.fn() }
    let resolve!: (value: typeof runtime) => void
    create.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const first = acquirePiRuntime(model('pending'))
    const second = acquirePiRuntime(model('pending'))
    for (let i = 0; i < 8; i++) (await acquirePiRuntime(model(`other-${i}`))).release()
    resolve(runtime)
    const leases = await Promise.all([first, second])
    expect(leases[0].runtime).toBe(runtime)
    expect(leases[1].runtime).toBe(runtime)
    expect(runtime.dispose).not.toHaveBeenCalled()
    leases.forEach(lease => lease.release())
  })

  it('创建失败不会污染缓存，下一次相同配置可以重试', async () => {
    create.mockRejectedValueOnce(new Error('creation failed'))
    await expect(acquirePiRuntime(model('retry'))).rejects.toThrow('creation failed')
    const recovered = await acquirePiRuntime(model('retry'))
    expect(create).toHaveBeenCalledTimes(2)
    expect(recovered.runtime.dispose).not.toHaveBeenCalled()
    recovered.release()
  })
})
