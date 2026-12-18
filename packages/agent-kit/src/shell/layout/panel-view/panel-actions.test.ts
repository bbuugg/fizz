/** 防回归：面板操作菜单按标签登记，切标签取各自那份；清理不误删新登记。 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearPanelActions,
  getPanelActions,
  panelActionsVersion,
  resetPanelActions,
  resolvePanelEntryBadge,
  setPanelActions,
  type PanelActionItem
} from './panel-actions'

function item(id: string, badge?: PanelActionItem['badge']): PanelActionItem {
  return { id, label: id, onSelect: () => undefined, badge }
}

beforeEach(() => {
  resetPanelActions()
})

describe('panel-actions 登记表', () => {
  it('按标签登记 / 读取；未登记返回同一个空数组引用', () => {
    expect(getPanelActions('chat:1')).toEqual([])
    expect(getPanelActions('chat:1')).toBe(getPanelActions('chat:2'))

    const items = [item('a')]
    setPanelActions('chat:1', items)
    expect(getPanelActions('chat:1')).toBe(items)
    expect(getPanelActions('chat:2')).toEqual([])
    expect(getPanelActions(null)).toEqual([])
  })

  it('同一份数组不重复通知；换新数组才 +1', () => {
    const items = [item('a')]
    setPanelActions('chat:1', items)
    const version = panelActionsVersion()
    setPanelActions('chat:1', items)
    expect(panelActionsVersion()).toBe(version)

    setPanelActions('chat:1', [item('b')])
    expect(panelActionsVersion()).toBe(version + 1)
  })

  it('清理只删自己登记的那一份（防旧 effect 清掉新登记）', () => {
    const first = [item('a')]
    const second = [item('b')]
    setPanelActions('chat:1', first)
    setPanelActions('chat:1', second)
    clearPanelActions('chat:1', first)
    expect(getPanelActions('chat:1')).toBe(second)
    clearPanelActions('chat:1', second)
    expect(getPanelActions('chat:1')).toEqual([])
  })

  it('登记空数组等于注销', () => {
    setPanelActions('chat:1', [item('a')])
    setPanelActions('chat:1', [])
    expect(getPanelActions('chat:1')).toEqual([])
  })
})

describe('resolvePanelEntryBadge 入口徽标汇总', () => {
  it('累加顶层与子菜单的数字徽标，忽略 0 / false', () => {
    const badge = resolvePanelEntryBadge([
      item('a', 2),
      item('b', 0),
      item('c', false),
      { id: 'group', label: 'group', badge: 1, children: [item('d', 3)] }
    ])
    expect(badge).toMatchObject({ content: 6, tone: 'primary' })
  })

  it('数字超过上限时显示 max+（默认 99）', () => {
    expect(resolvePanelEntryBadge([item('a', 120)])?.content).toBe('99+')
    expect(resolvePanelEntryBadge([item('a', { content: 12, max: 9 })])?.content).toBe('9+')
  })

  it('自定义徽标优先于数字汇总，并保留语气与说明', () => {
    const badge = resolvePanelEntryBadge([
      item('a', 2),
      item('b', { content: '运行中', tone: 'danger', label: '有任务运行中' }),
      item('c', '另一颗')
    ])
    expect(badge).toEqual({ content: '运行中', tone: 'danger', label: '有任务运行中' })
  })

  it('没有有效徽标时返回 null', () => {
    expect(resolvePanelEntryBadge([item('a'), item('b', 0), item('c', false)])).toBeNull()
    expect(resolvePanelEntryBadge([])).toBeNull()
  })
})
