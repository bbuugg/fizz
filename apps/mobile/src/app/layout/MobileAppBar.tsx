/**
 * 手机版的窗口级顶栏 —— **一条顶替桌面三条 chrome**。
 *
 * ## 它替掉了什么
 *
 * 手机上原来叠着三层 36px 的桌面外壳：品牌顶栏 + 主区域标签条（VS Code 那套方形
 * 标签、可拖拽分屏）+ 底部状态栏（系统监控 / 日志 / 更新）。
 * 竖屏本来只有 600–800px 高，三条 chrome 就吃掉 100px+，观感就是一个被压扁的桌面应用。
 * 现在顶栏只留这一条悬浮胶囊栏（底部胶囊导航只在首页 / 设置页显示）：
 *
 * - **左**：返回首页按钮（首页才是会话列表）；
 * - **中**：当前会话的标题。标题只有 `ConversationTab` 知道（会话名 / 草稿 / 工作区
 *   兜底都归它），所以由它用 portal 送进 `shared/lib/mobile-conversation-header.ts`
 *   的具名槽位。**操作入口只有一颗**：紧随标题右侧的 `PanelActionsMenu`（与桌面标签条
 *   右端同一份，按活动标签取面板自己登记的菜单，点击展开），不再往顶栏里塞一排按钮；
 * - **右**：后台任务徽标、SFTP 传输徽标、运行中的 SSH 隧道徽标、保活的 SSH 终端徽标（有事才出现，见下）。
 *
 * ## 只有这一条，标题与菜单同一行
 *
 * 原先会话名在正文上方另起一行（`ViewHeader` 的标题），菜单按钮在上、标题在下一行，
 * 一条 44px 的 chrome 白白多出来。现在标题并入顶栏、紧挨菜单按钮右侧；正文里不再有
 * 浮在消息区上的工具条（操作都在 `PanelActionsMenu` 里），消息列表因此可以从顶部正常排。
 *
 * ## 单标签：没有标签条，也没有标签列表
 *
 * 手机版**不支持多标签**（`panel-store` 的 `setSingleTabMode`，由 `main.tsx` 打开）：
 * 打开一个会话 / 工具 = 把它换成当前视图，旧标签连同它的终端 PTY 与流式订阅一起收起。
 * 所以这里没有标签条、标签列表与关闭按钮 —— 换「看哪个会话」由左上角返回首页到列表，
 * 换「看什么」就是替换当前标签。
 *
 * ## 手机版不做的两件事
 *
 * **应用日志**：原先在「更多」菜单里，入口与面板一起移除（`PanelView` 不再渲染
 * `LogsPanel`）。设置走底部胶囊导航的「设置」页签，不在这条顶栏上 —— 同一个动作两个入口，
 * 点了一个的人会以为另一个没反应。
 *
 * ⚠️ 别再在顶栏上挂「标签 / 多窗口」那类按钮：一旦有入口，用户就会以为后台还有别的
 * 标签在跑 —— 而单标签模式下它们真的不存在（`openTab` 已经把旧的收起了）。
 * **后台任务徽标是例外**：它显示的是服务端真实在跑的任务（别的会话、别的客户端起的也算），
 * 单标签模式下点开是一张清单，不是「标签列表」；一条任务都没有时它自己回 null，
 * 不占宽度。
 *
 * 它本来挂在桌面那条底部状态栏里（`app-shell.tsx` 的 `actions` 槽），手机壳没有那条栏
 * （`styles.css` 把 `--status-bar-height` 压成 0），所以搬到这里 —— 否则转到后台的克隆 /
 * 安装跑起来之后，用户离开那个页面就再也看不见它了。
 *
 * ⚠️ 本工程是**手机壳**：从 `app-shell.tsx` 到这里都按手机形态写死，不再按窗口宽度
 * 分岔（共享组件内部的 `useIsMobile` 是它们自己的事，真机上同样落在手机分支）。
 */
import { useCallback } from 'react'
import { setMobileConversationHeaderSlot } from '@fizz/agent-kit/shared/lib/mobile-conversation-header'
import { useActiveTabKey } from '@fizz/agent-kit/shared/lib/panel-store'
import { isConversationTabKey, isPluginTabKey } from '@fizz/agent-kit/shared/lib/panel-tabs'
import { usePluginViewStackState } from '@fizz/agent-kit/shared/lib/plugin-view-stack'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { MobilePanelActionsMenu } from '@/app/layout/MobilePanelActionsMenu'
import { MobileSubpageHeader } from '@/app/layout/MobileSubpageHeader'

export function MobileAppBar({
  onBack,
  onClosePlugin
}: {
  onBack: () => void
  /** 插件标签的显式关闭入口（关闭整个插件标签并过关闭守卫） */
  onClosePlugin?: () => void | Promise<void>
}) {
  const t = useT()
  /** 当前标签的面板操作菜单（由面板自己登记；没有登记时那颗入口不渲染） */
  const activeTab = useActiveTabKey()
  const pluginStackKey = activeTab && isPluginTabKey(activeTab) ? activeTab : ''
  const pluginStack = usePluginViewStackState(pluginStackKey)
  const nestedPluginView = pluginStack.active.length > 1

  /**
   * 会话顶栏槽位：`ConversationTab` 在单标签模式下把 `ViewHeader` portal 到这里。
   * ref 回调必须稳定（见 `PanelView` 里 `registerPanelBody` 的同一条理由），
   * 否则每次重渲染都会「注销 → 重新登记」一遍，槽里的内容白白重挂。
   */
  const headerSlotRef = useCallback((node: HTMLDivElement | null) => {
    setMobileConversationHeaderSlot(node)
  }, [])

  return (
    <MobileSubpageHeader
      className={activeTab && isConversationTabKey(activeTab) ? 'bg-gradient-to-b from-background to-transparent' : undefined}
      backLabel={t(nestedPluginView ? '返回上一级' : '返回首页')}
      onBack={onBack}
      titleSlotRef={headerSlotRef}
      right={
        <MobilePanelActionsMenu
          tabKey={activeTab}
          onClosePlugin={onClosePlugin}
          triggerClassName="app-no-drag"
        />
      }
    />
  )
}
