/**
 * 设置页之间的**跳转**：只暴露「打开另一个设置项」，不规定层级。
 *
 * 设置不是一棵固定的树 —— 语音页要能跳到插件页、模型页要能跳到插件页、插件详情里
 * 也可能指向别的设置项。所以子页不拿 `tab` 的兄弟关系，而是拿一个动作：给目标 tab id
 * 就行。宿主（桌面两栏 / 手机页面栈）自己决定是切内容区还是压新页。
 */
import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SettingsSubpageHeader } from '@fizz/ui/settings-navigation'
import type { SettingsPlatform } from '@fizz/agent-kit/features/settings/types'

export interface SettingsSubpageTarget {
  /** 子页顶栏标题（手机栈页头 / 桌面内联页头都用它） */
  title: string
  /** 子页参数（例如模型配置 id、MCP server id、插件 id） */
  params?: Record<string, string>
}

export interface SettingsNavigationValue {
  /** 打开另一个设置项；目标不在当前宿主菜单里时由宿主忽略或退回 */
  openTab: (tab: string, title?: string) => void
  /** 打开当前设置项下的子页 */
  openSubpage: (subpage: string, target: SettingsSubpageTarget) => void
  /** 返回上一级子页（桌面内联栈 / 无原生返回键的宿主用；手机栈由页面栈帧自己处理） */
  back: () => void
  /**
   * 当前宿主用外层页面栈承载每一级（手机）：每个子页已经是独立栈页并带公共顶栏
   * `MobileSubpageHeader`，内容里不再重复画 `SettingsSubpageHeader`。
   *
   * ⚠️ 窄屏 web / desktop 的两级布局也是 `stacked: true`（由面板自己画标题栏），
   * 所以**不能用它判断「手机专属」**，那要看 `platform`。
   */
  stacked: boolean
  /**
   * 当前宿主平台。与导航形态 `stacked` 正交：窄屏 web 同样是 stacked 两级布局，
   * 但不是手机宿主要用普通按钮 / 桌面列表形态；手机专属操作据此区分。
   */
  platform: SettingsPlatform
}

const SettingsNavigationContext = createContext<SettingsNavigationValue | null>(null)

export function SettingsNavigationProvider({
  value,
  children
}: {
  value: SettingsNavigationValue
  children: ReactNode
}) {
  return (
    <SettingsNavigationContext.Provider value={value}>
      {children}
    </SettingsNavigationContext.Provider>
  )
}

const NOOP_NAVIGATION: SettingsNavigationValue = {
  openTab: () => {},
  openSubpage: () => {},
  back: () => {},
  stacked: false,
  platform: 'desktop'
}

/** 子页里取跳转动作；没有宿主（单测 / 独立渲染）时给一个空实现。 */
export function useSettingsNavigation(): SettingsNavigationValue {
  return useContext(SettingsNavigationContext) ?? NOOP_NAVIGATION
}

/**
 * 桌面 / 非页面栈宿主的内联子页顶栏：手机页面栈里由 `MobileSubpageHeader` 统一提供，
 * 这里渲染空；桌面则由它画「返回 + 标题」，返回动作接宿主的子页栈。
 */
export function SettingsInlineSubpageHeader({
  title,
  backLabel,
  onBack,
  left,
  right
}: {
  title: string
  backLabel: string
  /** 不传时使用宿主子页栈的返回动作 */
  onBack?: () => void
  left?: ReactNode
  right?: ReactNode
}) {
  const nav = useSettingsNavigation()
  if (nav.stacked) return null
  return (
    <SettingsSubpageHeader
      title={title}
      backLabel={backLabel}
      onBack={onBack ?? nav.back}
      left={left}
      right={right}
    />
  )
}


export interface SettingsPageHeaderSlots {
  left: HTMLElement | null
  right: HTMLElement | null
}

const SettingsPageHeaderContext = createContext<SettingsPageHeaderSlots>({ left: null, right: null })

/** 宿主页面的公共顶栏左右槽位；页面通过 `SettingsPageHeaderPortal` 往里面挂按钮。 */
export function SettingsPageHeaderProvider({
  left,
  right,
  children
}: {
  left: HTMLElement | null
  right: HTMLElement | null
  children: ReactNode
}) {
  return (
    <SettingsPageHeaderContext.Provider value={{ left, right }}>
      {children}
    </SettingsPageHeaderContext.Provider>
  )
}

export function useSettingsPageHeader(): SettingsPageHeaderSlots {
  return useContext(SettingsPageHeaderContext)
}

/**
 * 把页面自己的操作按钮挂到公共顶栏槽位（手机页面栈的 `MobileSubpageHeader`）。
 * 没有槽位的宿主（桌面 / 独立渲染 / 单测）直接不渲染。
 */
export function SettingsPageHeaderPortal({
  side,
  children
}: {
  side: 'left' | 'right'
  children: ReactNode
}) {
  const slots = useSettingsPageHeader()
  const target = slots[side]
  return target ? createPortal(children, target) : null
}
