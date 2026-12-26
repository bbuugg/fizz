/** 防回归：agent-trace 插件图标作为独立图片加载时也不能退回黑白默认色。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('agent-trace icon', () => {
  it('uses an explicit accent stroke instead of currentColor or monochrome black/white', () => {
    const svg = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8')
    expect(svg).toContain('stroke="#8b5cf6"')
    expect(svg).not.toContain('currentColor')
    expect(svg).not.toContain('stroke="#000000"')
    expect(svg).not.toContain('stroke="#ffffff"')
  })
})
