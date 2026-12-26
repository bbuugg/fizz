"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { PanelLeft } from 'lucide-react'
import { getAgentHost } from '@fizz/agent-client/host'
import { Button } from '@fizz/ui/button'
import { AppBrand } from '@fizz/agent-kit/shared/components/AppBrand'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { setSidebarCollapsed } from '@fizz/agent-kit/shared/lib/sidebar-collapsed'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { MobileSidebarToggle } from './MobileSidebarToggle'
import { TitleBarSearch } from './TitleBarSearch'

/** 只有宿主接触窗口桥。两个宽度均为 CSS px，不随控件密度改变。 */
export interface ShellChromeSlots {
  /** 原生标题栏左侧菜单槽（目前桌面不再使用，保留供将来扩展） */
  menu?: ReactNode
  /** 注入到底部状态栏左下角菜单弹层里的额外入口（桌面「视图」子菜单） */
  statusMenuView?: ReactNode
  windowControls?: ReactNode
  windowControlsWidth?: number
  trafficLightsWidth?: number
}
export const ShellChrome = createContext<ShellChromeSlots>({})

interface HeaderLayout {
  integrated: boolean
  leftInset: number
  rightInset: number
  reportCrowded: (id: string, crowded: boolean) => void
}
export const HeaderLayoutContext = createContext<HeaderLayout>({
  integrated: false, leftInset: 0, rightInset: 0, reportCrowded: () => {}
})

/** 左列由活动栏和侧栏撑开。主区跨两行，各组的标题与车身始终用同一棵分屏树。 */
export function WorkspaceLayout({ mobile, collapsed, hasSidebar, main, children }: {
  mobile: boolean
  collapsed: boolean
  hasSidebar: boolean
  main: ReactNode
  /** 左列中的活动栏、侧栏与拖拽条。 */
  children: ReactNode
}) {
  const t = useT()
  const slots = useContext(ShellChrome)
  const native = getAgentHost().capabilities.nativeTitleBar
  const { menu, windowControls, windowControlsWidth = 0, trafficLightsWidth = 0 } = native ? slots : {}
  // 角落组拖得太窄时顶栏独占一行。只切换网格行，主区宽度不变，避免来回触发降级。
  const [crowded, setCrowded] = useState<ReadonlySet<string>>(() => new Set())
  const reportCrowded = useCallback((id: string, value: boolean) => {
    setCrowded((prev) => {
      if (prev.has(id) === value) return prev
      const next = new Set(prev)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const integrated = !mobile && !crowded.size
  const compact = integrated && collapsed
  // 网页收起后只留 logo 展开入口；只有原生标题栏把操作键随窗口按钮搬到右侧。
  const showTools = native || mobile || !collapsed
  // 收起后右上角不再放搜索按钮，只按仍会渲染的菜单键 / 展开键预留宽度。
  const toolsWidth = showTools
    ? 28 * (Number(Boolean(menu)) + (compact ? 0 : 1) + Number(!mobile && hasSidebar && !collapsed))
    : 0
  const leftInset = !mobile && collapsed ? trafficLightsWidth : 0
  // 与主面板 `pr-1.5` / `md:pt-1.5` 的留白对齐（桌面根字号 16px → 6px），让控制区落在白色面板内。
  const panelInset = 6
  const rightInset = mobile
    ? 0
    : windowControlsWidth + (native ? 24 : 0) + (collapsed ? toolsWidth : 0) + panelInset
  const layout = useMemo(() => ({ integrated, leftInset, rightInset, reportCrowded }),
    [integrated, leftInset, rightInset, reportCrowded])
  const toggleLabel = collapsed ? t('展开侧栏') : t('收起侧栏')
  const brand = (
    <AppBrand
      className={cn(!compact && 'ml-1 flex-1')}
      iconClassName="size-4.5"
      nameClassName={compact ? 'hidden' : 'hidden text-xs @min-[152px]:inline'}
    />
  )
  const tools = showTools ? (
    <div className="app-no-drag flex shrink-0 items-center">
      {menu}
      {!compact && <TitleBarSearch />}
      {!mobile && hasSidebar && !collapsed && (
        <Button
          variant="ghost" size="icon" className="size-[28px] text-muted-foreground"
          title={toggleLabel} aria-label={toggleLabel} aria-expanded={!collapsed}
          onClick={() => setSidebarCollapsed(!collapsed)}
        >
          <PanelLeft />
        </Button>
      )}
    </div>
  ) : null

  return (
    <div
      className="relative grid min-h-0 flex-1"
      style={{ gridTemplateColumns: 'auto minmax(0, 1fr)', gridTemplateRows: 'var(--app-titlebar-height) minmax(0, 1fr)' }}
    >
      <div className="col-start-1 row-start-2 flex min-h-0">{children}</div>
      <main className={cn(
        // `pr-1.5`：面板右缘与窗口右缘留一条 6px 的画布缝（顶栏按钮 / 窗口控件落在白面板内）。
        'col-start-2 flex min-h-0 min-w-0 flex-col pr-1.5',
        /*
         * `md:pt-1.5` 只属于**融合态**（`integrated`：顶栏并进主面板顶部，面板从窗口上沿
         * 起、自己让出 6px）。顶栏被挤到独占一行（分栏后窗口变窄 → `crowded`）时，主面板
         * 已经落到 `row-start-2`、紧挨顶栏下方，再加这 6px 顶部留白会让顶部灰区比底部
         * （状态栏）凭空高一截 —— 用户报的「顶部的 titlebar 加上内容区内边距更高」。
         */
        integrated ? 'row-span-2 row-start-1 md:pt-1.5' : 'row-start-2',
        mobile && 'px-2'
      )}>
        <HeaderLayoutContext.Provider value={layout}>{main}</HeaderLayoutContext.Provider>
      </main>
      {/*
        ⚠️ 标题栏必须排在 `<main>` **之后**（布局靠 grid 定位，视觉 / z-20 叠放不变）：
        Electron 的拖拽区按 DOM 顺序结算「后声明的 drag 覆盖先声明的 no-drag」。
        主面板的横向滚动标签栏里，滚出视口的 `app-no-drag` 标签矩形**不会被 overflow 裁剪**，
        会一路伸进左侧标题栏；标题栏若在前面，整个侧栏顶部会被这些隐形矩形减成不可拖。
      */}
      {/* inline-size 隔离标题的固有宽度，侧栏动画期间不能把网格左列撑开。 */}
      <header
        className={cn(
          'app-drag @container relative z-20 col-start-1 row-start-1 flex min-w-0 items-center select-none',
          integrated ? '' : 'col-span-2',
          compact ? 'justify-center' : 'gap-1 overflow-clip px-1'
        )}
        style={{
          // macOS 收起后，品牌移到交通灯右侧。只借用左上角标签栏的留白，活动栏保持原宽。
          marginRight: compact ? -leftInset : 0,
          paddingLeft: trafficLightsWidth || undefined,
          paddingRight: integrated ? undefined : windowControlsWidth + 4
        }}
      >
        {mobile && <MobileSidebarToggle className="app-no-drag" />}
        {collapsed && hasSidebar ? (
          <Button
            type="button" variant="ghost" size="icon"
            className={cn('app-no-drag size-[28px] cursor-pointer', !compact && 'mr-auto w-auto pr-1')}
            title={toggleLabel} aria-label={toggleLabel} aria-expanded={false}
            onClick={() => setSidebarCollapsed(false)}
          >
            {brand}
          </Button>
        ) : brand}
        {!compact && tools}
      </header>
      <div className={cn(
        'absolute z-30 flex items-center',
        integrated
          // 与主面板的 `pr-1.5 md:pt-1.5` 对齐：md 起顶栏也从 6px 留白处开始，
          // 控制区必须保持整条标签栏高度（top 6px + 36px），否则比标签栏矮 6px、图标中心偏高 3px。
          ? 'right-1.5 top-0 h-[var(--app-titlebar-height)] md:top-1.5'
          : 'right-0 top-0 h-[var(--app-titlebar-height)]'
      )}>
        {compact && tools}
        {native && integrated && <div className="app-drag h-full w-[24px]" />}
        {integrated && windowControls ? (
          // 裁掉关闭按钮悬停背景的右上角，与白色面板圆角对齐。
          <div className="h-full shrink-0 overflow-hidden rounded-tr-md max-md:rounded-tr-lg">
            {windowControls}
          </div>
        ) : windowControls}
      </div>
    </div>
  )
}
