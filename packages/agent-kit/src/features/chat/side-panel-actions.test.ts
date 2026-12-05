/** Guards SidePanel context-menu close ranges so actions never cross their tab list. */
import { describe, expect, it } from 'vitest'
import { sideTabCloseKeys } from './side-panel-actions'

const tabs = ['terminal:1', 'files', 'git', 'browser']

describe('sideTabCloseKeys', () => {
  it('closes only the targeted tab', () => {
    expect(sideTabCloseKeys(tabs, 'git', 'current')).toEqual(['git'])
  })

  it('closes all tabs except the target', () => {
    expect(sideTabCloseKeys(tabs, 'git', 'others')).toEqual(['terminal:1', 'files', 'browser'])
  })

  it('closes the tabs on either side of the target', () => {
    expect(sideTabCloseKeys(tabs, 'git', 'left')).toEqual(['terminal:1', 'files'])
    expect(sideTabCloseKeys(tabs, 'git', 'right')).toEqual(['browser'])
  })

  it('closes all tabs in the same side panel', () => {
    expect(sideTabCloseKeys(tabs, 'git', 'all')).toEqual(tabs)
  })

  it('does nothing when the target is no longer in the tab list', () => {
    expect(sideTabCloseKeys(tabs, 'missing', 'all')).toEqual([])
  })
})
