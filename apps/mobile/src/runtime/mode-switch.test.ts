// 防止切换环境误走退出登录、并发切换或停止失败后仍切换到新环境。
import { describe, expect, it, vi } from 'vitest'
import { createRuntimeModeSwitcher } from './mode-switch'

describe('mobile runtime mode switching', () => {
  it('waits for local cleanup, persists the selection and reboots the client without logging out', async () => {
    const events: string[] = []
    const change = createRuntimeModeSwitcher({
      mode: 'local', resetClient: () => { events.push('reset') },
      stopLocal: async () => { events.push('stop') },
      saveMode: (mode) => { events.push(mode) },
      reload: () => { events.push('reload') },
      onSwitching: vi.fn(), onError: vi.fn()
    })
    await change('remote')
    expect(events).toEqual(['stop', 'reset', 'remote', 'reload'])
  })

  it('does not stop the engine or clear remote credentials when selecting local mode', async () => {
    const stopLocal = vi.fn()
    const reload = vi.fn()
    const change = createRuntimeModeSwitcher({
      mode: 'remote', stopLocal, saveMode: vi.fn(), reload, resetClient: vi.fn(),
      onSwitching: vi.fn(), onError: vi.fn()
    })
    await change('local')
    expect(stopLocal).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('ignores duplicate taps while a switch is waiting for cleanup', async () => {
    let finish!: () => void
    const stopLocal = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    const saveMode = vi.fn()
    const change = createRuntimeModeSwitcher({
      mode: 'local', stopLocal, saveMode, reload: vi.fn(), resetClient: vi.fn(),
      onSwitching: vi.fn(), onError: vi.fn()
    })
    const pending = change('remote')
    await change('remote')
    expect(stopLocal).toHaveBeenCalledOnce()
    expect(saveMode).not.toHaveBeenCalled()
    finish()
    await pending
    expect(saveMode).toHaveBeenCalledOnce()
  })

  it('keeps the original selection after a failed stop and allows retry', async () => {
    const stopLocal = vi.fn().mockRejectedValueOnce(new Error('stop failed')).mockResolvedValue(undefined)
    const saveMode = vi.fn()
    const onError = vi.fn()
    const change = createRuntimeModeSwitcher({
      mode: 'local', stopLocal, saveMode, reload: vi.fn(), resetClient: vi.fn(),
      onSwitching: vi.fn(), onError
    })
    await change('remote')
    expect(saveMode).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'stop failed' }))
    await change('remote')
    expect(saveMode).toHaveBeenCalledWith('remote')
  })

  it('does not reload if persisting the selection fails', async () => {
    const reload = vi.fn()
    const onSwitching = vi.fn()
    const onError = vi.fn()
    const change = createRuntimeModeSwitcher({
      mode: 'remote', stopLocal: vi.fn(), resetClient: vi.fn(),
      saveMode: () => { throw new Error('storage full') }, reload, onSwitching, onError
    })
    await change('local')
    expect(reload).not.toHaveBeenCalled()
    expect(onSwitching.mock.calls).toEqual([[true], [false]])
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'storage full' }))
  })

  it('does nothing when selecting the current environment', async () => {
    const reload = vi.fn()
    const onSwitching = vi.fn()
    const change = createRuntimeModeSwitcher({
      mode: 'remote', stopLocal: vi.fn(), resetClient: vi.fn(),
      saveMode: vi.fn(), reload, onSwitching, onError: vi.fn()
    })
    await change('remote')
    expect(reload).not.toHaveBeenCalled()
    expect(onSwitching).not.toHaveBeenCalled()
  })
})
