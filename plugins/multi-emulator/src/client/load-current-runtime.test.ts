/** 防回归：当前运行时加载失败必须可见，过期 / 卸载的请求不得更新当前游戏。 */
import { describe, expect, it } from 'vitest'
import { loadCurrentRuntime } from './load-current-runtime'

describe('loadCurrentRuntime', () => {
  it('返回当前请求的加载结果', async () => {
    expect(await loadCurrentRuntime(async () => 'core', () => true)).toEqual({ status: 'ready', data: 'core' })
  })
  it('当前请求加载失败时返回明确的错误状态', async () => {
    expect(await loadCurrentRuntime(async () => { throw new Error('offline') }, () => true)).toEqual({ status: 'error' })
  })
  it('过期请求失败时只返回 stale，不报告当前游戏启动失败', async () => {
    expect(await loadCurrentRuntime(async () => { throw new Error('offline') }, () => false)).toEqual({ status: 'stale' })
  })
  it('加载完成前切换请求时丢弃旧的成功结果', async () => {
    let current = true
    const result = loadCurrentRuntime(async () => { current = false; return 'old core' }, () => current)
    expect(await result).toEqual({ status: 'stale' })
  })
})
