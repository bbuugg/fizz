/**
 * 终端**悬浮条**的动作槽：外层（终端标签）把自己想挂的入口交给终端。
 *
 * 从前这里是「右上角操作区的额外节点」（`terminal-header-slot`）：命令历史 + AI 助手
 * 并排挂在终端右上角，会占掉终端顶部一块、也容易被当成标题栏。现在主区域终端标签
 * （有 `tabKey`）的动作交给标签条右端的面板操作菜单，没有标签 key 的终端（侧栏 /
 * 容器工作台）才渲染可拖动的横向悬浮条（`TerminalFloatBar`）；入口由外层通过这个
 * context 提供，终端统一排进菜单 / 条上的动作区。
 *
 * 不提供时取到空数组（容器工作台、侧栏终端等调用方）：只剩终端自己的动作；
 * 没有悬浮条的终端也不会多出空位。
 */
import { createContext, useContext, type ReactNode } from 'react'

/** 悬浮条动作区里的一项 */
export interface TerminalAction {
  /** 稳定标识（渲染的 key） */
  key: string
  /** 名字：图标按钮的 tooltip 与 aria-label */
  label: string
  icon: ReactNode
  onClick: () => void
  /** 对应的浮层正开着（命令历史）：条上那一颗高亮 */
  active?: boolean
}

const TerminalActionsContext = createContext<TerminalAction[]>([])

export const TerminalActionsProvider = TerminalActionsContext.Provider

/** 读外层挂进悬浮条的动作（没有就是空数组） */
export function useTerminalActions(): TerminalAction[] {
  return useContext(TerminalActionsContext)
}
