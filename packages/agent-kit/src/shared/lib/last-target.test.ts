/**
 * 防回归：「上次用过的模型」这份 localStorage 偏好的读写口径。
 *
 * 它决定**新会话预选什么**。两条容易写错的规矩：
 *
 * 1. 存坏了（手改 / 旧版本残留 / 字段不全）必须读成 `null` —— 界面显示「选择模型」，
 *    绝不能因为解析失败就替用户挑清单第一项（那会发到一个他从没选过的模型上）；
 * 2. `rememberTarget` 要把「没选具体配置」挡掉、并且只存最小字段：`ChatTarget` 上
 *    可能带别的字段，原样 JSON 化进去会让这份偏好与 `LastTarget` 的形状漂开。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadLastTarget, rememberTarget, saveLastTarget } from './last-target'

const KEY = 'fizz.web.lastTarget'

/** node 环境没有 localStorage：用一个 Map 顶住（只实现本模块用到的两个方法） */
function stubStorage(initial?: string): Map<string, string> {
  const store = new Map<string, string>()
  if (initial !== undefined) store.set(KEY, initial)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  })
  return store
}

beforeEach(() => {
  vi.unstubAllGlobals()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('loadLastTarget：读不出来的都当没存过', () => {
  it('没存过 → null', () => {
    stubStorage()
    expect(loadLastTarget()).toBeNull()
  })

  it.each([
    ['不是 JSON', '{oops'],
    ['缺 configId', JSON.stringify({ backend: 'builtin' })],
    ['configId 是空串', JSON.stringify({ backend: 'builtin', configId: '' })],
    ['backend 不认识', JSON.stringify({ backend: 'nope', configId: 'cfg-1' })],
    ['存的是 null', 'null'],
  ])('%s → null', (_label, raw) => {
    stubStorage(raw)
    expect(loadLastTarget()).toBeNull()
  })

  it('内置后端原样读回（带 modelId）', () => {
    stubStorage(JSON.stringify({ backend: 'builtin', configId: 'cfg-1', modelId: 'model-a' }))
    expect(loadLastTarget()).toEqual({ backend: 'builtin', configId: 'cfg-1', modelId: 'model-a' })
  })

  it('ACP 原样读回（agent 是 configId）', () => {
    stubStorage(JSON.stringify({ backend: 'acp', configId: 'agent-1', modelId: 'model-x' }))
    expect(loadLastTarget()).toEqual({ backend: 'acp', configId: 'agent-1', modelId: 'model-x' })
  })
})

describe('rememberTarget：选中即记，只存最小形状', () => {
  it('裁剪掉多余字段，只留 backend / configId / modelId', () => {
    const store = stubStorage()
    // 调用方传的是 `ChatTarget`，真机上可能挂着别的字段（变量形式绕开字面量的多余属性检查）
    const fromPicker = {
      backend: 'acp' as const,
      configId: 'agent-1',
      modelId: 'model-x',
      acpModes: { available: [] },
    }
    rememberTarget(fromPicker)
    expect(JSON.parse(store.get(KEY)!)).toEqual({
      backend: 'acp',
      configId: 'agent-1',
      modelId: 'model-x',
    })
  })

  it('没选具体配置（configId 为空 / 传 null）什么都不写', () => {
    const store = stubStorage()
    rememberTarget(null)
    rememberTarget({ backend: 'builtin' })
    rememberTarget({ backend: 'builtin', configId: '' })
    expect(store.has(KEY)).toBe(false)
  })

  it('先存后读能对上（新会话预选的那条链路）', () => {
    stubStorage()
    saveLastTarget({ backend: 'builtin', configId: 'cfg-1', modelId: 'model-a' })
    expect(loadLastTarget()).toEqual({ backend: 'builtin', configId: 'cfg-1', modelId: 'model-a' })
  })
})
