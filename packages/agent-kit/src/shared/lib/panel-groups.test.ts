/**
 * SidePanel / ViewPanel 共用分组模型：锁住标签跨组移动、拖拽分栏和组内排序的结构约束。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { collectGroupIds } from './pane-layout'
import {
  alignToTabs,
  groupOfTab,
  initialState,
  moveTabToGroup,
  reorderInGroup,
  splitTabToGroup
} from './panel-groups'

describe('panel groups', () => {
  let state = initialState([])

  beforeEach(() => {
    state = initialState(['a', 'b', 'c'])
  })

  it('splits a dragged tab into a neighboring group and preserves the source group', () => {
    const sourceGroupId = groupOfTab(state, 'a')!
    const next = splitTabToGroup(state, 'b', sourceGroupId, 'right')
    const newGroupId = groupOfTab(next, 'b')!

    expect(newGroupId).not.toBe(sourceGroupId)
    expect(next.groups[sourceGroupId].tabIds).toEqual(['a', 'c'])
    expect(next.groups[newGroupId].tabIds).toEqual(['b'])
    expect(collectGroupIds(next.layout)).toEqual([sourceGroupId, newGroupId])
  })

  it('moves a tab into a group and reorders it at the requested insertion point', () => {
    const sourceGroupId = groupOfTab(state, 'a')!
    const split = splitTabToGroup(state, 'c', sourceGroupId, 'down')
    const targetGroupId = groupOfTab(split, 'c')!
    const merged = moveTabToGroup(split, 'b', targetGroupId, 0)

    expect(merged.groups[targetGroupId].tabIds).toEqual(['b', 'c'])
    const reordered = reorderInGroup(merged, targetGroupId, 'b', 2)
    expect(reordered.groups[targetGroupId].tabIds).toEqual(['c', 'b'])
  })

  it('removes closed tabs and empty groups while keeping layout valid', () => {
    const sourceGroupId = groupOfTab(state, 'a')!
    const split = splitTabToGroup(state, 'c', sourceGroupId, 'left')
    const next = alignToTabs(split, ['a', 'b'])

    expect(groupOfTab(next, 'c')).toBeNull()
    expect(collectGroupIds(next.layout)).toEqual([sourceGroupId])
    expect(next.groups[sourceGroupId].tabIds).toEqual(['a', 'b'])
  })
})
