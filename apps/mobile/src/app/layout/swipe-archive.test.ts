/** 防回归：轻划只反馈、不提交；回弹、隐藏行和反向滑动不能误归档，首页沿用真实归档接口。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { archiveSwipeProgress } from './swipe-archive'

const swipe = readFileSync(new URL('./MobileSwipeArchive.tsx', import.meta.url), 'utf8')
const list = readFileSync(new URL('./MobileConversationList.tsx', import.meta.url), 'utf8')

describe('archive swipe thresholds', () => {
  it('separates visual feedback from commitment', () => {
    expect(archiveSwipeProgress(27, 100)).toEqual({ ready: false, commit: false })
    expect(archiveSwipeProgress(28, 100)).toEqual({ ready: true, commit: false })
    expect(archiveSwipeProgress(54, 100)).toEqual({ ready: true, commit: false })
    expect(archiveSwipeProgress(55, 100)).toEqual({ ready: true, commit: true })
  })

  it('scales with row width and accepts overscroll', () => {
    expect(archiveSwipeProgress(220, 400).commit).toBe(true)
    expect(archiveSwipeProgress(219, 400).commit).toBe(false)
    expect(archiveSwipeProgress(500, 400).commit).toBe(true)
  })

  it('never commits at rest, backwards, or without layout', () => {
    for (const [offset, width] of [[0, 400], [-200, 400], [400, 0], [400, -1]]) {
      expect(archiveSwipeProgress(offset, width)).toEqual({ ready: false, commit: false })
    }
  })
})

describe('mobile swipe archive wiring', () => {
  it('prevents running-avatar overflow from creating a vertical scroller inside the row', () => {
    expect(swipe).toContain('overflow-x-auto overflow-y-hidden')
    expect(swipe).toContain('relative snap-start overflow-clip bg-background')
  })

  it('静止时不铺绿色底层，滑出归档区时从左侧透明渐变到 primary', () => {
    expect(swipe).toContain("revealed ? 'bg-gradient-to-r from-transparent to-primary' : 'bg-background'")
    expect(swipe).not.toContain('overflow-hidden bg-primary')
  })

  it('uses native snapping, gates commitment on interaction and blocks post-swipe clicks', () => {
    expect(swipe).toContain('snap-x snap-mandatory')
    expect(swipe).toContain('armedRef.current && progress.commit')
    expect(swipe).toContain('disabled || busyRef.current')
    expect(swipe).toContain('onClickCapture')
    expect(swipe).toContain('event.stopPropagation()')
    expect(swipe).not.toContain('onPointerMove')
  })

  it('respects reduced motion, cleans animations, and restores failures without deleting DOM', () => {
    expect(swipe).toContain('if (!reducedMotion)')
    expect(swipe).toContain('animationRef.current?.cancel()')
    expect(swipe).toContain('mountedRef.current && !succeeded')
    expect(swipe).toContain("left: 0, behavior: reducedMotion ? 'instant' : 'smooth'")
    expect(swipe).not.toContain('.remove()')
    expect(list).toContain('disabled={renaming || exiting}')
  })

  it('preserves the drawer fallback and offers undo only after confirmed archival', () => {
    expect(list).toContain('<ActionDrawerTrigger asChild>{row}</ActionDrawerTrigger>')
    expect(list).toContain('await app.archiveConversation(conversation.id, true)')
    expect(list).toContain('if (succeeded)')
    expect(list).toContain("label: t('撤销')")
    expect(list).toContain('app.archiveConversation(conversation.id, false)')
  })
})
