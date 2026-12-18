/** 防回归：ACP 经 fizz-browser MCP 调浏览器时工具名带命名空间，必须仍能触发面板自动打开。 */
import { describe, expect, it } from 'vitest'
import { isFizzBrowserToolName } from './browser-tool-name'

describe('isFizzBrowserToolName', () => {
  it('识别内置 Agent 的裸工具名', () => {
    expect(isFizzBrowserToolName('browser_navigate')).toBe(true)
    expect(isFizzBrowserToolName('browser_snapshot')).toBe(true)
  })

  it('识别 ACP 上报的 fizz-browser 命名空间工具名', () => {
    expect(isFizzBrowserToolName('mcp__fizz-browser__browser_navigate')).toBe(true)
    expect(isFizzBrowserToolName('fizz-browser__browser_click')).toBe(true)
  })

  it('browser_close 不触发自动打开', () => {
    expect(isFizzBrowserToolName('browser_close')).toBe(false)
    expect(isFizzBrowserToolName('mcp__fizz-browser__browser_close')).toBe(false)
  })

  it('其他 MCP 的 browser_* 与非浏览器工具不命中', () => {
    expect(isFizzBrowserToolName('mcp__playwright__browser_navigate')).toBe(false)
    expect(isFizzBrowserToolName('mcp__fizz-history__history_read')).toBe(false)
    expect(isFizzBrowserToolName('tool')).toBe(false)
  })
})
