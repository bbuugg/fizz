/** 会话窗口上下限与模型上限的合并口径。 */
import { describe, expect, it } from 'vitest'
import { MIN_CONTEXT_WINDOW, resolveEffectiveContextWindow } from './model-settings'

/** 防回归：会话窗口设有 20k 下限与模型上限；未设置时继续跟随模型 / 服务端兜底。 */
describe('resolveEffectiveContextWindow', () => {
  const models = [{ id: 'small', contextWindow: 64_000 }, { id: 'default' }]

  it('无会话覆盖时跟随模型上限或 fallback', () => {
    expect(resolveEffectiveContextWindow(models, 'small', null, 200_000)).toBe(64_000)
    expect(resolveEffectiveContextWindow(models, 'default', undefined, 128_000)).toBe(128_000)
  })

  it('允许会话调低窗口，但绝不超过模型上限', () => {
    expect(resolveEffectiveContextWindow(models, 'small', 32_000, 200_000)).toBe(32_000)
    expect(resolveEffectiveContextWindow(models, 'small', 96_000, 200_000)).toBe(64_000)
  })

  it('会话覆盖不会低于 20k；模型上限低于 20k 时仍服从模型上限', () => {
    expect(resolveEffectiveContextWindow(models, 'small', 1_000, 200_000)).toBe(MIN_CONTEXT_WINDOW)
    expect(resolveEffectiveContextWindow([{ id: 'tiny', contextWindow: 16_000 }], 'tiny', 1_000)).toBe(16_000)
  })

  it('忽略非法会话值并回到模型上限', () => {
    expect(resolveEffectiveContextWindow(models, 'small', Number.NaN, 200_000)).toBe(64_000)
    expect(resolveEffectiveContextWindow(models, 'small', -1, 200_000)).toBe(64_000)
  })
})

