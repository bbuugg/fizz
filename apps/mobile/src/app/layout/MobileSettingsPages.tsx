"use client";

/**
 * 手机版设置的两个页面视图：**设置首页**（底部胶囊导航的一级页面，挂在分页器里）
 * 与**某个设置项的内容页**（压在外壳 `MobilePageStack` 上的独立页面）。
 *
 * 首页是和首页 / 定时任务并列的一级页面：左右滑动进入，顶栏与首页 / 定时任务一致
 * （左侧大文字标题、无返回键）；内容页自带标题栏与返回键，从任何入口（设置首页、
 * 模型选择器、定时任务表单…）都能压进当前页面栈，返回时自然回到来源页。
 */
import { useState } from 'react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentShortcutConfig } from '@fizz/agent-kit/shared/lib/shortcuts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { SettingsNavList } from '@fizz/ui/settings-navigation'
import { SettingsContent } from '@fizz/agent-kit/features/settings/SettingsContent'
import {
  SettingsNavigationProvider,
  SettingsPageHeaderProvider,
  type SettingsNavigationValue
} from '@fizz/agent-kit/features/settings/navigation'
import type {
  SettingsExtraGroup,
  SettingsNavGroup
} from '@fizz/agent-kit/features/settings/types'
import { MobileSubpageHeader } from '@/app/layout/MobileSubpageHeader'

/** 页面内滚动区底部留白：避开手势条安全区。 */
const SCROLL_BOTTOM = 'pb-[max(1rem,var(--safe-area-inset-bottom,0px))]'

export function MobileSettingsHomePage({
  groups,
  onOpenTab
}: {
  groups: readonly SettingsNavGroup[]
  /** 打开某个设置项页面（由外壳压入内容页栈）；标题由调用方 / 栈宿主解析 */
  onOpenTab: (tab: string, title: string) => void
}) {
  const tr = useT()
  return (
    <div
      className="flex h-full min-h-0 w-full flex-col bg-muted text-foreground"
      style={{ paddingTop: 'var(--safe-area-inset-top, 0px)' }}
    >
      <header className="relative z-10 flex h-14 shrink-0 items-center gap-2 px-3">
        <h1 className="min-w-0 flex-1 truncate text-[1.375rem] leading-8 font-semibold text-foreground">
          {tr('设置')}
        </h1>
      </header>
      {/* 设置首页是底部胶囊导航的一级页：底部留出胶囊导航高度（与首页 `.mobile-home-list`
          同一份 `--mobile-bottom-nav-space`），最后一项才能滚到胶囊上方而不是被盖住。 */}
      <div
        className="min-h-0 flex-1 overflow-y-auto px-2 pt-2 no-scrollbar"
        style={{ paddingBottom: 'var(--mobile-bottom-nav-space)' }}
      >
        <SettingsNavList
          groups={groups}
          drillDown
          grouped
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
  subpage,
  params,
  title,
  extraGroups,
  app,
  shortcuts,
  onSaveShortcuts,
  onShortcutRecordingChange,
  onPushPage,
  onBack
}: {
  tab: string
  /** 当前设置项内部子页；每一级子页都由外壳压成独立栈页 */
  subpage?: string
  params?: Record<string, string>
  title: string
  extraGroups: SettingsExtraGroup[]
  app: AgentApp
  shortcuts: AgentShortcutConfig[]
  onSaveShortcuts: (shortcuts: AgentShortcutConfig[]) => void
  onShortcutRecordingChange: (recording: boolean) => void
  /** 跨项跳转与子页跳转都压入同一个页面栈，返回 / 右滑逐级退回 */
  onPushPage: (
    tab: string,
    title?: string,
    options?: { subpage?: string; params?: Record<string, string> }
  ) => void
  onBack: () => void
}) {
  const tr = useT()
  const [leftSlot, setLeftSlot] = useState<HTMLDivElement | null>(null)
  const [rightSlot, setRightSlot] = useState<HTMLDivElement | null>(null)
  const navigation: SettingsNavigationValue = {
    openTab: (nextTab, nextTitle) => onPushPage(nextTab, nextTitle),
    openSubpage: (nextSubpage, target) =>
      onPushPage(tab, target.title, { subpage: nextSubpage, params: target.params }),
    back: onBack,
    stacked: true,
    platform: 'mobile'
  }
  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-muted text-foreground">
      <MobileSubpageHeader
        className="bg-inherit"
        title={title}
        backLabel={tr('返回')}
        onBack={onBack}
        left={<div ref={setLeftSlot} className="flex min-h-10 items-center gap-1 [&:empty]:hidden" />}
        right={<div ref={setRightSlot} className="flex min-h-10 items-center gap-1 [&:empty]:hidden" />}
      />
      <div className={`min-h-0 flex-1 overflow-auto p-2 ${SCROLL_BOTTOM} no-scrollbar`}>
        <SettingsNavigationProvider value={navigation}>
          <SettingsPageHeaderProvider left={leftSlot} right={rightSlot}>
            <SettingsContent
              tab={tab}
              subpage={subpage}
              params={params}
              extraGroups={extraGroups}
              app={app}
              shortcuts={shortcuts}
              onSaveShortcuts={onSaveShortcuts}
              onShortcutRecordingChange={onShortcutRecordingChange}
            />
          </SettingsPageHeaderProvider>
        </SettingsNavigationProvider>
      </div>
    </div>
  )
}
