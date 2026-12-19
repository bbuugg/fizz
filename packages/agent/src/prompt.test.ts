/**
 * 防回归：协作模式只替换身份与协作约定，不能把工作区信息、通用工具约定、安全边界和规划段落弄丢。
 */
import { describe, expect, it } from 'vitest'
import { buildAgentSystemPrompt } from './prompt'

describe('buildAgentSystemPrompt · 模式提示词', () => {
  it('普通模式保持原有编码助手身份', () => {
    const prompt = buildAgentSystemPrompt('/ws', 'demo')
    expect(prompt).toContain('You are an AI Agent running in Fizz (a coding and operations assistant).')
    expect(prompt).toContain('Your job: understand the user’s intent')
    expect(prompt).toContain('Task planning (multi-step tasks):')
    expect(prompt).not.toContain('coordination agent')
  })

  it('协作模式替换为协调者身份并保留公共段落', () => {
    const prompt = buildAgentSystemPrompt(
      '/ws',
      'demo',
      [],
      undefined,
      undefined,
      undefined,
      'collaboration'
    )
    expect(prompt).toContain('coordination agent in Fizz collaboration mode')
    expect(prompt).toContain('“demo” (/ws)')
    expect(prompt).toContain('terminal CLI agent workers')
    expect(prompt).toContain('Work directly yourself only when needed')
    expect(prompt).toContain('worker_send')
    expect(prompt).toContain('worker_start')
    expect(prompt).toContain('[worker 通知]')
    expect(prompt).toContain('Always use paths relative to the workspace root')
    expect(prompt).toContain('Before dangerous operations')
    expect(prompt).toContain('Task planning (multi-step tasks):')
    expect(prompt).not.toContain('a coding and operations assistant')
  })
})
