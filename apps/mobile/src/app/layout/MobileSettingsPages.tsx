"use client";

/**
 * 手机版设置的两个页面视图：**设置首页**（底部胶囊导航的一级页面，挂在分页器里）
 * 与**某个设置项的内容页**（压在外壳 `MobilePageStack` 上的独立页面）。
 *
 * 两者不分「一级 / 二级」：首页能像首页 / 定时任务那样左右滑动进入，返回键回到分页器
 * 首页；内容页自带标题栏与返回键，从任何入口（设置首页、模型选择器、定时任务表单…）
 * 都能压进当前页面栈，返回时自然回到来源页。
 */
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentShortcutConfig } from '@fizz/agent-kit/shared/lib/shortcuts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { SettingsNavList } from '@fizz/ui/settings-navigation'
import { SettingsContent } from '@fizz/agent-kit/features/settings/SettingsContent'
import type {
  SettingsExtraGroup,
  SettingsNavGroup
} from '@fizz/agent-kit/features/settings/types'
import { MobileSubpageHeader } from '@/app/layout/MobileSubpageHeader'

/** 页面内滚动区底部留白：避开手势条安全区。 */
const SCROLL_BOTTOM = 'pb-[max(1rem,var(--safe-area-inset-bottom,0px))]'

export function MobileSettingsHomePage({
  groups,
  onOpenTab,
  onBack
}: {
  groups: readonly SettingsNavGroup[]
  /** 打开某个设置项页面（由外壳压入内容页栈）；标题由调用方 / 栈宿主解析 */
  onOpenTab: (tab: string, title: string) => void
  /** 一级页面没有上一页：返回键回到分页器首页 */
  onBack: () => void
}) {
  const tr = useT()
  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-surface-1 text-foreground">
      <MobileSubpageHeader title={tr('设置')} backLabel={tr('返回')} onBack={onBack} />
      {/* 设置首页是底部胶囊导航的一级页：底部留出胶囊导航高度（与首页 `.mobile-home-list`
          同一份 `--mobile-bottom-nav-space`），最后一项才能滚到胶囊上方而不是被盖住。 */}
      <div
        className="min-h-0 flex-1 overflow-y-auto px-2 pt-2 no-scrollbar"
        style={{ paddingBottom: 'var(--mobile-bottom-nav-space)' }}
      >
        <SettingsNavList
          groups={groups}
          drillDown
          onSelect={(item) => {
            if (item.action) {
              item.action()
              return
            }
            onOpenTab(item.id, item.label)
          }}
        />
      </div>
    </div>
  )
}

export function MobileSettingsDetailPage({
  tab,
  title,
  extraGroups,
  app,
  shortcuts,
  onSaveShortcuts,
  onShortcutRecordingChange,
  onBack
}: {
  tab: string
  title: string
  extraGroups: SettingsExtraGroup[]
  app: AgentApp
  shortcuts: AgentShortcutConfig[]
  onSaveShortcuts: (shortcuts: AgentShortcutConfig[]) => void
  onShortcutRecordingChange: (recording: boolean) => void
  onBack: () => void
}) {
  const tr = useT()
  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-surface-1 text-foreground">
      <MobileSubpageHeader title={title} backLabel={tr('返回')} onBack={onBack} />
      <div className={`min-h-0 flex-1 overflow-auto p-2 ${SCROLL_BOTTOM} no-scrollbar`}>
        <SettingsContent
          tab={tab}
          extraGroups={extraGroups}
          app={app}
          shortcuts={shortcuts}
          onSaveShortcuts={onSaveShortcuts}
          onShortcutRecordingChange={onShortcutRecordingChange}
        />
      </div>
    </div>
  )
}
