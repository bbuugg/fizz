/** 防回归：普通巡检插件也能复用调度；预算跨恢复累计；重启、降权、插话均不能偷偷续跑。 */
import { describe, expect, it, vi } from 'vitest'
import { createManagedTasks } from './task-scheduler'
import type { PluginTaskStart } from './tasks'

const input = { id: 'inspect-123', conversationId: 'c', title: 'inspect', authorized: true, data: 0 } as const
function setup() {
  let disk: unknown
  const runs: Promise<void>[] = []
  const result = { userIntervened: false, permissionMode: 'full', finishReason: 'done', tokens: 7 }
  const turns = { validate: vi.fn(async () => {}), run: vi.fn(async (_input: { maxOutputTokens?: number }) => result) }
  const background = {
    start: vi.fn(async (task: PluginTaskStart) => {
      runs.push(task.run({ signal: new AbortController().signal, log: vi.fn() }))
    }),
    cancel: vi.fn(async () => {}), isRunning: () => false
  }
  const host = () => createManagedTasks('audit', background, turns, {
    async readJson<T>(_key: string, fallback: T) { return structuredClone(disk ?? fallback) as T },
    async writeJson(_key, value) { disk = structuredClone(value) }
  }, vi.fn())
  const mount = (service = host()) => service.define({
    kind: 'inspection', limits: { maxRounds: 3, maxDurationMs: 10000, maxTokens: 10 },
    parse: Number,
    prepare: () => ({ text: 'inspect' }),
    decide: before => ({ status: 'continue', data: before + 1 })
  })
  return { mount, host, turns, runs, background, result }
}

describe('managed plugin tasks', () => {
  it('requires authorization before validation and respects the remaining token budget', async () => {
    const { mount, turns, runs } = setup()
    const tasks = mount()
    await expect(tasks.start({ ...input, authorized: false } as unknown as typeof input)).rejects.toThrow('授权')
    expect(turns.validate).not.toHaveBeenCalled()
    await tasks.start(input)
    await runs[0]
    expect(turns.run.mock.calls.map(([turn]) => turn.maxOutputTokens)).toEqual([10, 3])
    expect(await tasks.get('c')).toMatchObject({ status: 'paused', rounds: 2, tokens: 14, data: 2 })
    await expect(tasks.control({ ...input, action: 'resume' })).rejects.toThrow('预算')
  })

  it('recovers as paused without starting and requires renewed authorization', async () => {
    const { mount, background, runs } = setup()
    background.start.mockResolvedValueOnce(undefined)
    await mount().start(input)
    const recovered = mount()
    expect(await recovered.get('c')).toMatchObject({ status: 'paused', rounds: 0 })
    await expect(recovered.control({ ...input, action: 'resume', authorized: false })).rejects.toThrow('授权')
    await expect(recovered.control({ ...input, conversationId: 'other', action: 'stop' })).rejects.toThrow('不存在')
    expect(background.start).toHaveBeenCalledTimes(1)
    await recovered.control({ ...input, action: 'resume' })
    await runs[0]
    expect(await recovered.get('c')).toMatchObject({ rounds: 2 })
  })

  it('fences late turn results during runtime replacement without waiting for the model', async () => {
    const { host, mount, turns, runs, result } = setup()
    const old = host()
    let finish!: (value: typeof result) => void
    let enter!: () => void
    const pending = new Promise<typeof result>(resolve => { finish = resolve })
    const entered = new Promise<void>(resolve => { enter = resolve })
    turns.run.mockImplementationOnce(() => {
      enter()
      return pending
    })
    await mount(old).start(input)
    await entered
    await old.close()
    const replacement = mount()
    expect(await replacement.get('c')).toMatchObject({ status: 'paused' })
    await replacement.control({ ...input, action: 'stop' })
    finish(result)
    await runs[0]
    expect(await mount().get('c')).toMatchObject({ status: 'stopped', rounds: 0 })
  })

  it.each([{ userIntervened: true }, { permissionMode: 'confirm' }, { finishReason: 'aborted' }])('pauses on %o before the next turn', async interruption => {
    const { mount, runs, result } = setup()
    Object.assign(result, interruption)
    const tasks = mount()
    await tasks.start(input)
    await runs[0]
    expect(await tasks.get('c')).toMatchObject({ status: 'paused', rounds: 1, tokens: 7, data: 0 })
    await tasks.control({ ...input, action: 'resume' })
    await runs[1]
    expect(await tasks.get('c')).toMatchObject({ rounds: 2, tokens: 14 })
  })
})
