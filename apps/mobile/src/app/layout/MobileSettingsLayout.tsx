"use client";

/**
 * 手机版专用设置布局：菜单页 + 可叠加的二级 / 多级页面栈。
 *
 * 不复用共享的 `MobileSettingsPanel`：每一级页面（连同自己的标题栏）都是一整块
 * 可右滑返回的 `SwipeBackLayer`，右滑时整页（含 header）跟手位移，底层页面（含其
 * header）被遮罩盖住；返回一级后上一级页面的标题栏自然露出。页面栈用数组维护，
 * 以后加更深层级只需继续 push，返回就是 pop 一层。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Settings } from 'lucide-react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentShortcutConfig } from '@fizz/agent-kit/shared/lib/shortcuts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { SettingsNavList } from '@fizz/ui/settings-navigation'
import {
  buildSettingsGroups,
  hasSettingsTab,
  resolveInitialTab
} from '@fizz/agent-kit/features/settings/sections'
import { SettingsContent } from '@fizz/agent-kit/features/settings/SettingsContent'
import type {
  SettingsCommonProps,
  SettingsExtraGroup,
  SettingsNavGroup,
  SettingsTabId
} from '@fizz/agent-kit/features/settings/types'
import {
  MOBILE_PAGE_LEAVE_MS,
  MobilePageStack
} from '@/app/layout/MobilePageStack'
import { MobileSubpageHeader } from '@/app/layout/MobileSubpageHeader'

const LEAVE_MS = MOBILE_PAGE_LEAVE_MS

export interface MobileSettingsDetail {
  title: string
  back: () => void
}

interface SettingsLevel {
  key: string
  tab: string
  title: string
  /** false = 正在滑出，动画结束后移除 */
  open?: boolean
}

export function MobileSettingsLayout({
  app,
  shortcuts,
  onSaveShortcuts,
  onShortcutRecordingChange,
  extraGroups,
  initialTab,
  active,
  covered = false,
  onDetailChange,
  onReturnToPreviousView
}: SettingsCommonProps & {
  extraGroups: SettingsExtraGroup[]
  initialTab?: SettingsTabId
  /** 设置页当前是否在前台（不在时二级页不接管手势，退出后清空页面栈） */
  active: boolean
  /** 被更高层整页盖住：保留页面栈，只停用右滑返回手势 */
  covered?: boolean
  onDetailChange?: (detail: MobileSettingsDetail | null) => void
  /** Initial settings opened from another full-screen mobile view: backing out returns there. */
  onReturnToPreviousView?: () => void
}) {
  const tr = useT()
  const groups = useMemo<SettingsNavGroup[]>(
    () =>
      [
        ...buildSettingsGroups(app, 'mobile'),
        ...extraGroups
      ] as unknown as SettingsNavGroup[],
    [app, extraGroups]
  )

  const labelOf = useCallback(
    (tab: string): string =>
      groups.flatMap((group) => group.items).find((item) => item.id === tab)?.label ?? '',
    [groups]
  )

  const [selectedTab, setSelectedTab] = useState(() => resolveInitialTab(groups, initialTab))
  const [levels, setLevels] = useState<SettingsLevel[]>(() =>
    initialTab && hasSettingsTab(groups, initialTab)
      ? [{ key: `initial:${initialTab}`, tab: initialTab, title: labelOf(initialTab) }]
      : []
  )
  const levelsRef = useRef(levels)
  levelsRef.current = levels
  const leaveTimerRef = useRef<number | null>(null)
  const seqRef = useRef(0)

  const clearLeaveTimer = (): void => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
  }

  useEffect(
    () => () => {
      clearLeaveTimer()
    },
    []
  )

  const pop = useCallback((): void => {
    const current = levelsRef.current
    const top = [...current].reverse().find((level) => level.open !== false)
    if (!top) return
    const next = current.map((level) =>
      level.key === top.key ? { ...level, open: false } : level
    )
    levelsRef.current = next
    setLevels(next)
    clearLeaveTimer()
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null
      const kept = levelsRef.current.filter((level) => level.open !== false)
      levelsRef.current = kept
      setLevels(kept)
    }, LEAVE_MS)
  }, [])

  const push = useCallback((tab: string, title: string): void => {
    setSelectedTab(tab)
    const key = `${tab}:${++seqRef.current}`
    setLevels((prev) => [...prev, { key, tab, title, open: true }])
  }, [])

  const selectItem = (item: { id: string; label: string; action?: () => void }): void => {
    if (item.action) {
      item.action()
      return
    }
    push(item.id, item.label)
  }

  // 离开设置页后延迟清栈，避免滑出动画中途内容突然切回菜单。
  useEffect(() => {
    if (active) return
    const timer = window.setTimeout(() => {
      clearLeaveTimer()
      levelsRef.current = []
      setLevels([])
    }, LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [active])

  const top = [...levels].reverse().find((level) => level.open !== false) ?? null
  const backFromTop = useCallback((): void => {
    if (
      top &&
      levels.filter((level) => level.open !== false).length === 1 &&
      top.key.startsWith('initial:') &&
      onReturnToPreviousView
    ) {
      onReturnToPreviousView()
      return
    }
    pop()
  }, [top, levels, onReturnToPreviousView, pop])
  useEffect(() => {
    if (!onDetailChange) return
    if (!top) {
      onDetailChange(null)
      return
    }
    onDetailChange({ title: top.title, back: backFromTop })
  }, [top?.key, top?.title, onDetailChange, backFromTop])

  const detailPage = (level: SettingsLevel): ReactNode => (
    <>
      <MobileSubpageHeader
        title={level.title}
        backLabel={tr('返回')}
        onBack={backFromTop}
      />
      <div className="min-h-0 flex-1 overflow-auto p-2 pb-[var(--settings-scroll-bottom,0px)] no-scrollbar">
        <SettingsContent
          key={level.tab}
          tab={level.tab}
          extraGroups={extraGroups}
          app={app}
          shortcuts={shortcuts}
          onSaveShortcuts={onSaveShortcuts}
          onShortcutRecordingChange={onShortcutRecordingChange}
        />
      </div>
    </>
  )

  return (
    <MobilePageStack
      className="min-h-0 flex-1 bg-surface-1 text-foreground"
      baseClassName="bg-surface-1"
      base={
        <>
          <header className="flex h-14 shrink-0 items-center gap-2 px-3">
            <span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground">
              <Settings className="size-6" />
            </span>
            <h1 className="min-w-0 flex-1 truncate text-lg font-medium text-foreground">
              {tr('设置')}
            </h1>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-[var(--settings-scroll-bottom,0px)] no-scrollbar">
            <SettingsNavList
              groups={groups}
              value={selectedTab}
              drillDown
              onSelect={selectItem}
            />
          </div>
        </>
      }
      pages={levels.map((level) => ({
        key: level.key,
        open: level.open !== false,
        content: detailPage(level),
        onBack: level.key.startsWith('initial:') && levels.filter((item) => item.open !== false).length === 1
          ? backFromTop
          : pop,
        animateOnMount: !level.key.startsWith('initial:'),
        layerClassName: 'bg-surface-1'
      }))}
      onPop={pop}
      active={active && !covered}
    />
  )
}
