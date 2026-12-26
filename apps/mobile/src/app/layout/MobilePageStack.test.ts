/** 防回归：页面栈进出场用 GSAP 直接驱动，且关闭中的页仍保持栈内层级（不能被下层盖住）。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const stack = read('./MobilePageStack.tsx')
const layer = read('./SwipeBackLayer.tsx')

describe('MobilePageStack transitions', () => {
  it('uses GSAP for enter/exit and swipe snap-back instead of CSS class transitions', () => {
    expect(layer).toContain("import { gsap } from 'gsap'")
    expect(layer).toContain('useLayoutEffect')
    expect(layer).toContain('gsap.to(el')
    expect(layer).not.toContain('translate-x-full')
    expect(layer).not.toContain('transition-transform')
    expect(layer).not.toContain('transition-opacity')
  })

  it('keeps z-index by page position so closing page stays above its parent while animating out', () => {
    expect(stack).toContain('pages.map((page, index)')
    expect(stack).not.toContain('openIndex')
    expect(stack).toContain('zClass(index, LAYER_Z)')
  })
})
