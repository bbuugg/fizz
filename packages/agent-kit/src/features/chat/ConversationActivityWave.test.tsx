/** 防回归：侧栏用有无障碍名称的脑电波提示运行态，而不是时间位里的无语义装饰动画。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ConversationActivityWave } from './ConversationActivityWave'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (key: string) => key
}))

describe('ConversationActivityWave', () => {
  it('用有标签的状态图标显示运行中脑电波', () => {
    const html = renderToStaticMarkup(<ConversationActivityWave />)

    expect(html).toContain('role="status"')
    expect(html).toContain('aria-label="正在运行"')
    expect(html).toContain('viewBox="0 0 34 12"')
    expect(html).toContain('pathLength="34"')
    expect(html).toContain('animate-eeg-wave')
  })

  it('仅在用户未要求减少动效时沿波形播放动画', () => {
    const css = readFileSync(new URL('../../../../ui-tokens/src/theme.css', import.meta.url), 'utf8')

    expect(css).toMatch(/\.animate-eeg-wave\s*\{\s*@media \(prefers-reduced-motion: no-preference\)/)
    expect(css).toContain('animation: eeg-wave 1.6s linear infinite')
  })
})
