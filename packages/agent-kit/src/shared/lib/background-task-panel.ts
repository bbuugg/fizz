import type { BackgroundTaskDetail, BackgroundTaskView } from '@fizz/contracts/agent-api'

export interface TaskPanelState {
  open: boolean
  expandedId: string | null
  detail: BackgroundTaskDetail | null
}

export const closedTaskPanel: TaskPanelState = { open: false, expandedId: null, detail: null }

export function reconcileTaskPanel(panel: TaskPanelState, tasks: readonly Pick<BackgroundTaskView, 'id'>[]): TaskPanelState {
  // 徽标返回 null 不会卸载持有状态的组件；下批任务出现时必须从关闭态开始。
  if (!tasks.length) return closedTaskPanel
  if (panel.expandedId && !tasks.some(task => task.id === panel.expandedId)) {
    return { ...panel, expandedId: null, detail: null }
  }
  return panel
}
