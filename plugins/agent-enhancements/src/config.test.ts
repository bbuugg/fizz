/** 防回归：七个模块独立开关、配置隔离；关闭模块不注册能力，容器不重复装配上下文。 */
import { describe, expect, it } from 'vitest'
import { moduleConfig, moduleEnabled, moduleIds } from './config'

describe('Agent 增强模块配置', () => {
  it('默认开启六项增强，RTK 保持默认关闭', () => {
    expect(moduleIds.filter(id => moduleEnabled(undefined, id))).toEqual(['tool-intent', 'time-awareness', 'slash-commands', 'todowrite', 'mcp-tool-search', 'context-injection'])
  })
  it('模块关闭只影响自己，显式启用 RTK 才开启', () => {
    const config = { 'todowrite.enabled': false, 'rtk.enabled': true }
    expect(moduleEnabled(config, 'todowrite')).toBe(false)
    expect(moduleEnabled(config, 'rtk')).toBe(true)
    expect(moduleEnabled(config, 'tool-intent')).toBe(true)
  })
  it('配置按模块隔离，关闭后也不丢失内容', () => {
    const config = { 'todowrite.enabled': false, 'todowrite.planningPrompt': '', 'rtk.bin': 'custom', bin: 'ignored' }
    expect(moduleConfig(config, 'todowrite')).toEqual({ enabled: false, planningPrompt: '' })
    expect(moduleConfig(config, 'rtk')).toEqual({ bin: 'custom' })
    expect(config['todowrite.planningPrompt']).toBe('')
  })
  it('上下文附加提示词开关不影响模块总开关', () => {
    const config = { 'context-injection.enabled': true, 'context-injection.promptEnabled': false }
    expect(moduleEnabled(config, 'context-injection')).toBe(true)
    expect(moduleConfig(config, 'context-injection')).toEqual({ enabled: false })
  })
})
