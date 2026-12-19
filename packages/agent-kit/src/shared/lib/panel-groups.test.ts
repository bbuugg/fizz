/**
 * SidePanel / ViewPanel 共用分组模型：锁住标签跨组移动、拖拽分栏和组内排序的结构约束。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { collectGroupIds, type PaneNode } from './pane-layout'
import {
  activateTab,
  alignToTabs,
  applyAutoLayout,
  groupOfTab,
  initialState,
  moveGroupToGroup,
  moveTabToGroup,
  reorderInGroup,
  splitTabToGroup
} from './panel-groups'

function visualTabOrder(state: ReturnType<typeof initialState>): string[] {
  return collectGroupIds(state.layout).flatMap((gid) => state.groups[gid]?.tabIds ?? [])
}

function splitSums(node: PaneNode): number[] {
  if (node.type === 'leaf') return []
  return [
    node.sizes.reduce((sum, size) => sum + size, 0),
    ...node.children.flatMap(splitSums)
  ]
}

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

  it('整组合并后保留标签顺序和源组活动标签，只移除源组的格子', () => {
    const source = state.activeGroupId
    const split = splitTabToGroup(state, 'c', source, 'right')
    const target = split.activeGroupId
    const merged = moveGroupToGroup(split, source, target, 'center')

    expect(collectGroupIds(merged.layout)).toEqual([target])
    expect(merged.groups[source]).toBeUndefined()
    expect(merged.groups[target].tabIds).toEqual(['c', 'a', 'b'])
    expect(merged.groups[target].activeTabId).toBe('a')
    expect(merged.activeGroupId).toBe(target)
  })

  it('removes closed tabs and empty groups while keeping layout valid', () => {
    const sourceGroupId = groupOfTab(state, 'a')!
    const split = splitTabToGroup(state, 'c', sourceGroupId, 'left')
    const next = alignToTabs(split, ['a', 'b'])

    expect(groupOfTab(next, 'c')).toBeNull()
    expect(collectGroupIds(next.layout)).toEqual([sourceGroupId])
    expect(next.groups[sourceGroupId].tabIds).toEqual(['a', 'b'])
  })

  it('关掉最后一颗标签后回到空面板：没有标签，只保留一个空组占位', () => {
    const empty = alignToTabs(state, [])

    expect(visualTabOrder(empty)).toEqual([])
    expect(Object.values(empty.groups)).toHaveLength(1)
    expect(Object.values(empty.groups)[0]).toMatchObject({ tabIds: [], activeTabId: null })
    expect(collectGroupIds(empty.layout)).toHaveLength(1)
  })
})

describe('panel auto layout', () => {
  it('把全部标签拆成独立分栏并按列铺开（5 个标签 2 列 → 2/2/1 三行）', () => {
    const state = initialState(['a', 'b', 'c', 'd', 'e'])
    const next = applyAutoLayout(state, 'cols-2')

    expect(collectGroupIds(next.layout)).toHaveLength(5)
    expect(Object.values(next.groups).every((group) => group.tabIds.length === 1)).toBe(true)
    expect(visualTabOrder(next)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(next.layout.type).toBe('split')
    if (next.layout.type !== 'split') return
    expect(next.layout.direction).toBe('col')
    expect(next.layout.children.map((row) => (row.type === 'leaf' ? 1 : row.children.length))).toEqual([2, 2, 1])
    const firstRow = next.layout.children[0]
    expect(firstRow.type).toBe('split')
    if (firstRow.type === 'split') expect(firstRow.direction).toBe('row')
    expect(splitSums(next.layout).every((sum) => Math.abs(sum - 1) < 1e-9)).toBe(true)
  })

  it('按行数布局时先算列数：5 个标签 2 行 → 3/2 两行', () => {
    const state = initialState(['a', 'b', 'c', 'd', 'e'])
    const next = applyAutoLayout(state, 'rows-2')

    expect(next.layout.type).toBe('split')
    if (next.layout.type !== 'split') return
    expect(next.layout.direction).toBe('col')
    expect(next.layout.children.map((row) => (row.type === 'leaf' ? 1 : row.children.length))).toEqual([3, 2])
    expect(visualTabOrder(next)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('自动模式横屏优先列、竖屏优先行', () => {
    const state = initialState(['a', 'b'])
    const landscape = applyAutoLayout(state, 'auto', 'landscape')
    expect(landscape.layout.type).toBe('split')
    if (landscape.layout.type === 'split') expect(landscape.layout.direction).toBe('row')

    const portrait = applyAutoLayout(state, 'auto', 'portrait')
    expect(portrait.layout.type).toBe('split')
    if (portrait.layout.type === 'split') expect(portrait.layout.direction).toBe('col')
  })

  it('左一右多：左侧主栏 60% + 右侧其余标签上下堆叠', () => {
    const state = initialState(['a', 'b', 'c'])
    const next = applyAutoLayout(state, 'main-right')

    expect(next.layout.type).toBe('split')
    if (next.layout.type !== 'split') return
    expect(next.layout.direction).toBe('row')
    expect(next.layout.sizes).toEqual([0.6, 0.4])
    const right = next.layout.children[1]
    expect(right.type).toBe('split')
    if (right.type === 'split') {
      expect(right.direction).toBe('col')
      expect(right.children).toHaveLength(2)
    }
    expect(visualTabOrder(next)).toEqual(['a', 'b', 'c'])
  })

  it('保留原焦点标签所在的新组', () => {
    const state = activateTab(initialState(['a', 'b', 'c']), 'b')
    const next = applyAutoLayout(state, 'cols-2')

    expect(next.activeGroupId).toBe(groupOfTab(next, 'b'))
    expect(visualTabOrder(next)).toEqual(['a', 'b', 'c'])
  })

  it('空面板 / 单标签没有可拆分的布局，原样返回', () => {
    const empty = initialState([])
    expect(applyAutoLayout(empty, 'auto')).toBe(empty)
    const single = initialState(['a'])
    expect(applyAutoLayout(single, 'cols-3')).toBe(single)
  })
})
