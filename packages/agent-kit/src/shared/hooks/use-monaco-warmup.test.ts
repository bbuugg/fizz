/** 防回归：StrictMode 的 setup → cleanup → setup 不能永久取消 Monaco 预热。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ init: vi.fn(), configure: vi.fn() }))
vi.mock('@monaco-editor/react', () => ({ loader: { init: mocks.init } }))
vi.mock('@fizz/agent-kit/shared/lib/monaco-loader', () => ({ configureMonacoLoader: mocks.configure }))

describe('Monaco 空闲预热调度', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.init.mockResolvedValue(undefined)
    vi.useFakeTimers()
    vi.stubGlobal('document', {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([true, false])('cleanup 后能重新调度，执行后只初始化一次（idle=%s）', async (idle) => {
    vi.stubGlobal('window', {
      setTimeout, clearTimeout,
      ...(idle ? {
        requestIdleCallback: (run: () => void) => setTimeout(run, 10),
        cancelIdleCallback: clearTimeout,
      } : {}),
    })
    const { scheduleMonacoWarmup } = await import('./use-monaco-warmup')
    const cancel = scheduleMonacoWarmup()
    cancel?.()
    scheduleMonacoWarmup()
    await vi.runAllTimersAsync()
    expect(mocks.init).toHaveBeenCalledTimes(1)
    scheduleMonacoWarmup()
    await vi.runAllTimersAsync()
    expect(mocks.init).toHaveBeenCalledTimes(1)
  })
})
