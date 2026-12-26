/** 防回归：显式默认优先于插件 priority；临时选择不落盘；失效打开器不残留。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { findFileOpener, setFileOpeners } from './file-openers'
import { getFileOpenerDefaults, setDefaultFileOpener } from './file-opener-prefs'
vi.mock('./prefs-sync', () => ({ writePref: (key: string, value: string) => localStorage.setItem(key, value) }))

const low: PluginFileOpenerView = { pluginId: 'low', pluginName: 'Low', id: 'reader', surfaceId: 'view', extensions: ['pdf'], priority: 0, preview: true }
const high: PluginFileOpenerView = { ...low, pluginId: 'high', priority: 10 }

describe('默认文件打开方式', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) })
    setFileOpeners([low, high])
  })
  afterEach(() => { vi.unstubAllGlobals(); setFileOpeners([]) })
  it('未设置时为空，按 priority；手动设置后按扩展名大小写无关覆盖', () => {
    expect(getFileOpenerDefaults()).toEqual({})
    expect(findFileOpener('a.pdf', [low, high])).toEqual(high)
    setDefaultFileOpener('PDF', low)
    expect(findFileOpener('a.PDF', [low, high])).toEqual(low)
    expect(Object.keys(getFileOpenerDefaults())).toEqual(['pdf'])
  })
  it('临时选择不会改变默认，清除后恢复优先级', () => {
    setDefaultFileOpener('pdf', low)
    expect(findFileOpener('a.pdf', [low, high], high)).toEqual(high)
    expect(findFileOpener('a.pdf', [low, high])).toEqual(low)
    setDefaultFileOpener('pdf', null)
    expect(getFileOpenerDefaults()).toEqual({})
    expect(findFileOpener('a.pdf', [low, high])).toEqual(high)
  })
  it('停用、卸载、移除扩展名后清除默认，临时选择也不能使用失效注册', () => {
    setDefaultFileOpener('pdf', low)
    setFileOpeners([high])
    expect(getFileOpenerDefaults()).toEqual({})
    expect(findFileOpener('a.pdf', [high], low)).toEqual(high)
    setFileOpeners([low, high])
    setDefaultFileOpener('pdf', low)
    setFileOpeners([{ ...low, extensions: ['txt'] }, high])
    expect(getFileOpenerDefaults()).toEqual({})
  })
  it('加载中或断线的缺失注册表不能删除默认；成功返回空表才清理', () => {
    setDefaultFileOpener('pdf', low)
    setFileOpeners(undefined)
    expect(getFileOpenerDefaults().pdf).toEqual({ pluginId: 'low', id: 'reader' })
    setFileOpeners([low, high])
    expect(findFileOpener('a.pdf', [low, high])).toEqual(low)
    setFileOpeners([])
    expect(getFileOpenerDefaults()).toEqual({})
  })
  it('同插件多个打开器以注册 ID 区分，失效临时选择不会跨扩展名生效', () => {
    const other = { ...low, id: 'another', priority: 20 }
    setFileOpeners([low, other, high])
    setDefaultFileOpener('pdf', low)
    expect(findFileOpener('a.pdf', [low, other, high], other)).toEqual(other)
    expect(findFileOpener('a.pdf', [low, other, high])).toEqual(low)
    expect(findFileOpener('a.txt', [{ ...high, extensions: ['txt'] }], low)?.pluginId).toBe('high')
  })
  it('存储损坏、危险键及不支持的扩展名不会产生默认项', () => {
    localStorage.setItem('fizz.web.fileOpenerDefaults', '{')
    expect(getFileOpenerDefaults()).toEqual({})
    setDefaultFileOpener('__proto__', low)
    setDefaultFileOpener('txt', low)
    expect(getFileOpenerDefaults()).toEqual({})
  })
})
