/** 防回归：手机底部导航分页器的大幅 / 惯性滑动不能跳过相邻页，点击导航仍可直接选页。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const pager = readFileSync(new URL('./MobileTabPager.tsx', import.meta.url), 'utf8')

describe('mobile tab pager', () => {
  it('requires native swipes to stop at each page instead of skipping snap points', () => {
    const pageClassName = pager.match(/className="([^"]*\bsnap-center\b[^"]*)"/)?.[1]
    expect(pageClassName?.split(/\s+/)).toContain('snap-always')
    expect(pager).toContain('snap-x snap-mandatory overflow-x-auto')
  })

  it('temporarily disables snapping for direct navigation animations', () => {
    expect(pager).toContain("el.style.scrollSnapType = 'none'")
    expect(pager).toContain("el.style.scrollSnapType = ''")
    expect(pager).toContain('scrollToTab(value, smooth)')
  })
})
