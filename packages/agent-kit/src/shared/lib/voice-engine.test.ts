/**
 * 引擎选择的规则护栏。
 *
 * 这几条一旦错，症状都很隐蔽：
 * - 桌面端 `auto` 选了浏览器识别 → 麦克风亮着、永远不出字（Electron 没有识别服务）；
 * - 远端服务端 `auto` 选了本机 → 一段录音要先上传几百 KB 才出第一个字；
 * - 用户明确选了浏览器识别、却被「本机可用」顶掉 → 设置看起来没生效。
 */
import { describe, expect, it } from 'vitest'
import { resolveEngine } from './voice-engine'

describe('resolveEngine', () => {
  it('显式指定浏览器：浏览器可用就用，不可用就是 none（不偷偷换本机）', () => {
    expect(resolveEngine('browser', true, true, true)).toBe('browser')
    expect(resolveEngine('browser', true, false, true)).toBe('none')
  })

  it('显式指定本机：本机可用就用，不可用就是 none', () => {
    expect(resolveEngine('local', true, true, false)).toBe('local')
    expect(resolveEngine('local', false, true, true)).toBe('none')
  })

  it('auto + 后端在本机 → 本机（桌面端唯一能工作的那条）', () => {
    expect(resolveEngine('auto', true, true, true)).toBe('local')
  })

  it('auto + 后端在远端 → 浏览器识别优先（音频不出本机）', () => {
    expect(resolveEngine('auto', true, true, false)).toBe('browser')
  })

  it('auto + 远端且浏览器没有识别 → 回落到远端本机模型', () => {
    expect(resolveEngine('auto', true, false, false)).toBe('local')
  })

  it('两个都不可用 → none', () => {
    expect(resolveEngine('auto', false, false, true)).toBe('none')
    expect(resolveEngine('auto', false, false, false)).toBe('none')
  })
})
