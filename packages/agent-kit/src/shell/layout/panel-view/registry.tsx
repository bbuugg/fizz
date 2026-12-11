"use client";

import {
  createContext,
  useContext,
  memo,
  type ComponentType,
  type ReactNode,
} from 'react'
import type { TabMeta } from './types'

export interface PanelContentProps {
  tabKey: string
  active: boolean
}

export interface PanelTabMetaProps {
  tabKey: string
  children: (meta: TabMeta) => ReactNode
}

/**
 * 面板功能对壳层的贡献：壳层只负责按标签身份查找贡献并挂载它，不导入具体功能。
 * `matches` 暂时兼容现有的标签 key；后续可迁移成由创建面板时登记的显式 type。
 */
export interface PanelContribution {
  id: string
  matches: (tabKey: string) => boolean
  Content: ComponentType<PanelContentProps>
  TabMeta: ComponentType<PanelTabMetaProps>
  actions?: {
    /** 用户激活标签时的领域同步；布局焦点仍由壳层管理 */
    activate?: (tabKey: string) => void
    rename?: (tabKey: string, title: string) => void
    reload?: (tabKey: string) => void
  }
}

export interface PanelRegistry {
  resolve: (tabKey: string) => PanelContribution | undefined
}

export interface PanelRegistryActions {
  activate: (tabKey: string) => void
  rename: (tabKey: string, title: string) => void
  reload: (tabKey: string) => void
}

export interface PanelRegistryRuntime {
  registry: PanelRegistry
  actions: PanelRegistryActions
}

const PanelRegistryContext = createContext<PanelRegistryRuntime | null>(null)

export function PanelRegistryProvider({
  value,
  children,
}: {
  value: PanelRegistryRuntime
  children: ReactNode
}) {
  return <PanelRegistryContext.Provider value={value}>{children}</PanelRegistryContext.Provider>
}

export function usePanelRegistry(): PanelRegistryRuntime {
  const runtime = useContext(PanelRegistryContext)
  if (!runtime) {
    throw new Error('PanelView must be rendered inside a PanelRegistryProvider')
  }
  return runtime
}

/** 内容层的通用出口：具体 React 面板由外部贡献提供。 */
export const PanelContentSlot = memo(function PanelContentSlot({ tabKey, active }: PanelContentProps) {
  const { registry } = usePanelRegistry()
  const contribution = registry.resolve(tabKey)
  if (!contribution) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
        这个面板类型未注册，关闭后重新打开即可。
      </div>
    )
  }
  const Content = contribution.Content
  return <Content tabKey={tabKey} active={active} />
})

/** 标签条的通用出口：标签名、图标与状态由外部贡献负责。 */
export function PanelTabMetaSlot({ tabKey, children }: PanelTabMetaProps) {
  const { registry } = usePanelRegistry()
  const contribution = registry.resolve(tabKey)
  if (!contribution) {
     return children({ label: '标签', title: tabKey, icon: null, canRename: true })
  }
  const TabMetaView = contribution.TabMeta
  return <TabMetaView tabKey={tabKey}>{children}</TabMetaView>
}
