/** 防止清空最后一项后，下一批后台任务沿用旧面板的展开状态自动弹出。 */
import { describe, expect, it } from 'vitest'
import { closedTaskPanel, reconcileTaskPanel } from './background-task-panel'

describe('后台任务面板随可见清单刷新', () => {
  const viewing = { open: true, expandedId: 'a', detail: null }

  it('清空后再来新任务保持关闭，即使用户之前没点开日志', () => {
    for (const expandedId of ['a', null]) {
      const empty = reconcileTaskPanel({ ...viewing, expandedId }, [])
      expect(reconcileTaskPanel(empty, [{ id: 'b' }])).toEqual(closedTaskPanel)
    }
  })

  it('非空刷新保留用户开合选择，移除正在查看的任务只收起日志', () => {
    const tasks = [{ id: 'a' }, { id: 'b' }]
    expect(reconcileTaskPanel(viewing, tasks)).toEqual(viewing)
    expect(reconcileTaskPanel(closedTaskPanel, tasks)).toEqual(closedTaskPanel)
    expect(reconcileTaskPanel(viewing, [{ id: 'b' }])).toEqual({ ...closedTaskPanel, open: true })
  })
})
