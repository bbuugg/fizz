/** 防回归：步骤卸载期间跨过自动收起边界后，重新挂载不能复活旧的展开状态。 */
import { describe, expect, it } from 'vitest'
import { restoreFold } from './message-fold-state'

describe('步骤折叠状态恢复', () => {
  it('离屏时工具结束 / 整轮结束会收起，下次手动展开可以记住', () => {
    expect(restoreFold({ open: true }, false, 'tool-end')).toBe(false)
    expect(restoreFold({ open: true }, false, 'turn-end')).toBe(false)
    expect(restoreFold({ open: true, collapseKey: 'turn-end' }, false, 'turn-end')).toBe(true)
  })
  it('没有自动折叠时保留手动状态和首次默认值', () => {
    expect(restoreFold({ open: true }, false)).toBe(true)
    expect(restoreFold(undefined, true)).toBe(true)
    expect(restoreFold(undefined, false)).toBe(false)
  })
})
