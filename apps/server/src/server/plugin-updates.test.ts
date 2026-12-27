/** 防回归：批量更新串行复用单插件事务，失败继续、取消停止，不能在首个插件完成时锁死整批取消。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('./plugin-installer', () => ({ runPluginInstall: vi.fn() }))
import { runPluginInstall } from './plugin-installer'
import { runPluginUpdates } from './plugin-updates'

beforeEach(() => vi.resetAllMocks())
const options = () => ({ signal: new AbortController().signal, log: vi.fn(), commit: vi.fn() })

describe('runPluginUpdates', () => {
  it('逐个等待更新完成，所有插件均带更新意图，最后才提交整批任务', async () => {
    const opts = options()
    let release!: () => void
    vi.mocked(runPluginInstall).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    const running = runPluginUpdates(['first', 'second'], opts)
    expect(runPluginInstall).toHaveBeenCalledTimes(1)
    expect(opts.commit).not.toHaveBeenCalled()
    release()
    await running
    expect(vi.mocked(runPluginInstall).mock.calls.map(([input]) => input)).toEqual([
      { source: 'catalog', pluginId: 'first', update: true },
      { source: 'catalog', pluginId: 'second', update: true }
    ])
    expect(vi.mocked(runPluginInstall).mock.calls[0]![1]).toMatchObject({ signal: opts.signal, log: expect.any(Function) })
    expect(vi.mocked(runPluginInstall).mock.calls[0]![1].commit).toBeUndefined()
    expect(opts.commit).toHaveBeenCalledOnce()
    expect(opts.log).toHaveBeenCalledWith('批量更新完成：成功 2 个，失败 0 个')
  })

  it('某个插件失败仍继续其余插件，最终报告失败 ID 和原因', async () => {
    const opts = options()
    vi.mocked(runPluginInstall).mockRejectedValueOnce(new Error('依赖安装失败'))
    await expect(runPluginUpdates(['broken', 'healthy'], opts)).rejects.toThrow('broken：依赖安装失败')
    expect(runPluginInstall).toHaveBeenCalledTimes(2)
    expect(opts.log).toHaveBeenCalledWith('批量更新完成：成功 1 个，失败 1 个')
    expect(opts.commit).not.toHaveBeenCalled()
  })

  it('当前插件收到取消后等它回滚完成，不启动下一个插件', async () => {
    const controller = new AbortController()
    const opts = { ...options(), signal: controller.signal }
    let finishRollback!: () => void
    vi.mocked(runPluginInstall).mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { finishRollback = resolve })
      throw new Error('当前插件已回滚')
    })
    const running = runPluginUpdates(['current', 'next'], opts)
    controller.abort()
    expect(runPluginInstall).toHaveBeenCalledTimes(1)
    finishRollback()
    await expect(running).rejects.toThrow('当前插件已回滚')
    expect(runPluginInstall).toHaveBeenCalledTimes(1)
    expect(opts.commit).not.toHaveBeenCalled()
  })

  it('已完成的插件不回滚，插件间取消也不再启动新更新', async () => {
    const controller = new AbortController()
    const opts = { ...options(), signal: controller.signal }
    vi.mocked(runPluginInstall).mockImplementationOnce(async () => { controller.abort() })
    await expect(runPluginUpdates(['finished', 'next'], opts)).rejects.toThrow()
    expect(runPluginInstall).toHaveBeenCalledTimes(1)
    expect(opts.commit).not.toHaveBeenCalled()
  })

  it('开始前已取消时不更新任何插件', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(runPluginUpdates(['first'], { ...options(), signal: controller.signal })).rejects.toThrow()
    expect(runPluginInstall).not.toHaveBeenCalled()
  })
})
