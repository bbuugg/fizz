// 原生安装必须显式选择环境；hosted 不展示无原生能力的本地入口，持久化失败不能假装切换成功。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadMobileRuntimeMode, saveMobileRuntimeMode } from './mode'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value)
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('mobile runtime mode selection', () => {
  it('requires a first-run native selection without migrating legacy records', () => {
    localStorage.setItem('fizz.mobile.connection', '{"token":"legacy"}')
    expect(loadMobileRuntimeMode(true)).toBeNull()
    expect(loadMobileRuntimeMode(false)).toBe('remote')
  })

  it('persists both selections and ignores unsupported values', () => {
    saveMobileRuntimeMode('local')
    expect(loadMobileRuntimeMode(true)).toBe('local')
    expect(loadMobileRuntimeMode(false)).toBe('remote')
    saveMobileRuntimeMode('remote')
    expect(loadMobileRuntimeMode(true)).toBe('remote')
    localStorage.setItem('fizz.mobile.runtimeMode', 'invalid')
    expect(loadMobileRuntimeMode(true)).toBeNull()
  })

  it('does not silently reload when the selected mode could not be saved', () => {
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('storage full') } })
    expect(() => saveMobileRuntimeMode('local')).toThrow('storage full')
  })
})
