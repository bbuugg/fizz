/**
 * SidePanel / ViewPanel 共用分组模型：锁住标签跨组移动、拖拽分栏和组内排序的结构约束，
 * 防止自动合并 / 镜像布局丢失标签顺序、焦点或产生多余分隔节点；横 / 竖等分必须是单轴，不能折成网格。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { collectGroupIds, paneGroupRects, type PaneNode } from './pane-layout'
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
  describe.each(['horizontal', 'vertical'] as const)('%s 单轴等分', (mode) => {
    it.each([2, 3, 4, 5, 7])('%i 个标签始终沿指定轴等分，不受面板横竖屏影响', (count) => {
      const keys = Array.from({ length: count }, (_, index) => `chat:${index}`)
      for (const orientation of ['landscape', 'portrait'] as const) {
        const state = activateTab(initialState(keys), keys[1])
        const next = applyAutoLayout(state, mode, orientation)
        expect(next.layout.type).toBe('split')
        if (next.layout.type !== 'split') throw new Error('expected a split')
        expect(next.layout.direction).toBe(mode === 'horizontal' ? 'row' : 'col')
        expect(next.layout.children.map(child => child.type)).toEqual(keys.map(() => 'leaf'))
        expect(next.layout.sizes).toEqual(keys.map(() => 1 / count))
        expect(visualTabOrder(next)).toEqual(keys)
        expect(next.activeGroupId).toBe(groupOfTab(next, keys[1]))
        const rects = paneGroupRects(next.layout)
        keys.forEach((key, index) => {
          const rect = rects[groupOfTab(next, key)!]
          expect(rect.width).toBeCloseTo(mode === 'horizontal' ? 1 / count : 1)
          expect(rect.height).toBeCloseTo(mode === 'vertical' ? 1 / count : 1)
          expect(rect.left).toBeCloseTo(mode === 'horizontal' ? index / count : 0)
          expect(rect.top).toBeCloseTo(mode === 'vertical' ? index / count : 0)
        })
      }
    })
    it('从混合分栏重新等分时保留可视顺序、焦点和不透明标签 key', () => {
      const initial = initialState(['chat:1', 'terminal:2', 'files:3'])
      const split = activateTab(splitTabToGroup(initial, 'files:3', initial.activeGroupId, 'left'), 'terminal:2')
      const next = applyAutoLayout(split, mode)
      expect(visualTabOrder(next)).toEqual(['files:3', 'chat:1', 'terminal:2'])
      expect(next.activeGroupId).toBe(groupOfTab(next, 'terminal:2'))
      expect(splitSums(next.layout)).toEqual([1])
    })
    it('空面板与单标签保持原现场', () => {
      for (const keys of [[], ['chat:1']]) {
        const state = initialState(keys)
        expect(applyAutoLayout(state, mode)).toBe(state)
      }
    })
  })
  it('合并全部标签到焦点组，保留可视顺序与活动标签', () => {
    const original = initialState(['a', 'b', 'c', 'd'])
    const split = splitTabToGroup(original, 'd', original.activeGroupId, 'left')
    const state = activateTab(split, 'b')
    const next = applyAutoLayout(state, 'single')

    expect(next.layout.type).toBe('leaf')
    expect(collectGroupIds(next.layout)).toEqual([state.activeGroupId])
    expect(Object.keys(next.groups)).toEqual([state.activeGroupId])
    expect(next.groups[next.activeGroupId]).toEqual({
      id: state.activeGroupId,
      tabIds: ['d', 'a', 'b', 'c'],
      activeTabId: 'b'
    })
    expect(visualTabOrder(state)).toEqual(['d', 'a', 'b', 'c'])
    expect(Object.keys(state.groups)).toHaveLength(2)
  })

  it('已经在一组中时合并不改变现场', () => {
    const state = activateTab(initialState(['a', 'b', 'c']), 'b')
    expect(applyAutoLayout(state, 'single')).toBe(state)
  })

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

  it.each([3, 4])('左多右一：%i 个标签按顺序左侧堆叠 40% + 右侧主栏 60%', (count) => {
    const keys = ['a', 'b', 'c', 'd'].slice(0, count)
    const state = activateTab(initialState(keys), 'b')
    const next = applyAutoLayout(state, 'main-left', 'portrait')

    expect(collectGroupIds(next.layout)).toHaveLength(count)
    expect(Object.values(next.groups).every((group) => group.tabIds.length === 1)).toBe(true)
    expect(visualTabOrder(next)).toEqual(keys)
    expect(next.activeGroupId).toBe(groupOfTab(next, 'b'))
    expect(next.layout.type).toBe('split')
    if (next.layout.type !== 'split') return
    expect(next.layout.direction).toBe('row')
    expect(next.layout.sizes).toEqual([0.4, 0.6])
    const [left, right] = next.layout.children
    expect(right.type).toBe('leaf')
    expect(collectGroupIds(right)).toEqual([groupOfTab(next, keys[count - 1])])
    expect(left.type).toBe('split')
    if (left.type === 'split') {
      expect(left.direction).toBe('col')
      expect(left.children).toHaveLength(count - 1)
      expect(left.sizes).toEqual(keys.slice(1).map(() => 1 / (count - 1)))
    }
    expect(splitSums(next.layout).every((sum) => Math.abs(sum - 1) < 1e-9)).toBe(true)
  })

  it.each(['main-right', 'main-left'] as const)('%s 在两个标签时只生成左右分栏，不生成单子节点堆叠', (mode) => {
    const next = applyAutoLayout(initialState(['a', 'b']), mode)

    expect(visualTabOrder(next)).toEqual(['a', 'b'])
    expect(next.layout.type).toBe('split')
    if (next.layout.type !== 'split') return
    expect(next.layout.direction).toBe('row')
    expect(next.layout.sizes).toEqual(mode === 'main-right' ? [0.6, 0.4] : [0.4, 0.6])
    expect(next.layout.children.map((child) => child.type)).toEqual(['leaf', 'leaf'])
  })

  it('合并后可以再次自动拆分，保留全部标签与焦点', () => {
    const state = activateTab(initialState(['a', 'b', 'c']), 'b')
    const split = applyAutoLayout(state, 'main-left')
    const merged = applyAutoLayout(split, 'single')
    const next = applyAutoLayout(merged, 'cols-2')

    expect(collectGroupIds(next.layout)).toHaveLength(3)
    expect(visualTabOrder(next)).toEqual(['a', 'b', 'c'])
    expect(next.activeGroupId).toBe(groupOfTab(next, 'b'))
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
    expect(applyAutoLayout(empty, 'single')).toBe(empty)
    expect(applyAutoLayout(empty, 'main-left')).toBe(empty)
    const single = initialState(['a'])
    expect(applyAutoLayout(single, 'cols-3')).toBe(single)
    expect(applyAutoLayout(single, 'single')).toBe(single)
    expect(applyAutoLayout(single, 'main-left')).toBe(single)
  })
})
