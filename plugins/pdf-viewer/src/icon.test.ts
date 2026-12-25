/** 防回归：pdf-viewer 插件图标独立加载时保留显式配色，不依赖 currentColor。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('pdf-viewer icon', () => {
  it('使用显式颜色而不是 currentColor', () => {
    const svg = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8')
    expect(svg).toContain('#ef4444')
    expect(svg).not.toContain('currentColor')
  })
})
