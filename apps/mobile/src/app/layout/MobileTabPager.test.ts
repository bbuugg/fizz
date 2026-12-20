/** 防回归：左右滑页时胶囊导航立即跟随，并用滑动高亮层代替瞬间换底色。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const pager = readFileSync(new URL('./MobileTabPager.tsx', import.meta.url), 'utf8')
const bottomNav = readFileSync(new URL('./MobileBottomNav.tsx', import.meta.url), 'utf8')
const slidingHighlight = readFileSync(
  new URL('../../ui/sliding-highlight.tsx', import.meta.url),
  'utf8'
)

describe('mobile tab pager and bottom nav', () => {
  it('reports the nearest tab while scrolling instead of waiting for a settle timeout', () => {
    expect(pager).not.toContain('SETTLE_MS')
    expect(pager).not.toContain('settleTimerRef')
    expect(pager).toContain('onChangeRef.current(tab)')
    expect(pager).toContain('scrollEchoesRef.current.push(tab)')
    expect(pager).toContain('scrollEchoesRef.current = echoes.slice(echoIndex + 1)')
  })

  it('ignores intermediate scroll positions during a programmatic tab switch', () => {
    expect(pager).toContain('if (animatingRef.current) return')
    expect(pager).toContain('const tab = pagesRef.current[index]?.key')
  })

  it('slides the active capsule pill instead of toggling button backgrounds', () => {
    expect(bottomNav).toContain('SlidingHighlight')
    expect(bottomNav).toContain("activeSelector='[aria-current=\"page\"]'")
    expect(bottomNav).toContain('rounded-full bg-primary-soft')
    expect(bottomNav).toContain("selected ? 'text-primary' : 'text-muted-foreground hover:text-foreground'")
    expect(bottomNav).not.toContain("selected\n        ? 'bg-primary-soft")
    expect(slidingHighlight).toContain("'aria-current'")
  })

  it('uses a blurred frosted-glass capsule instead of plain translucency', () => {
    expect(bottomNav).toContain('backdrop-blur-[22px]')
    expect(bottomNav).toContain('backdrop-saturate-[180%]')
    expect(bottomNav).toContain('supports-[backdrop-filter]:bg-card/50')
    expect(bottomNav).not.toContain('bg-card/95')
  })

  it('keeps the bottom fade scrim below the capsule so the glass has real content behind it', () => {
    const styles = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8')
    const start = styles.indexOf('.mobile-bottom-nav-scrim {')
    const scrim = styles.slice(start, styles.indexOf('}', start) + 1)
    expect(scrim).toContain('height: calc(var(--safe-area-inset-bottom, 0px) + 0.75rem)')
    expect(scrim).not.toContain('+ 5rem')
  })
})
