"use client";

/**
 * 手机版主区域：**单标签面板**。
 *
 * 本工程（`apps/mobile`）在 `main.tsx` 里调了 `panel-store` 的 `setSingleTabMode(true)`，
 * 打开新会话 = 把当前标签换成它。所以这里没有标签条、标签列表、拖拽与分屏 ——
 * 换会话走侧栏抽屉，工具标签同样只是替换当前那一个。
 *
 * ## 状态从哪来
 *
 * 布局与分组状态全在 `panel-store.ts`（模块级 + `useSyncExternalStore`），本文件只**读**它。
 *
 * ## 布局：所有组铺满整块、只显示焦点组
 *
 * `MobilePaneStack` 把布局树里的每个组都叠在 `absolute inset-0` 上，非焦点组
 * `invisible`。单标签模式下布局通常只有一个组，保留叠放只为了两个边界：
 * ① 单标签替换到位之前的那一帧；② 老数据里残留的多组。用 `invisible` 而不是
 * `hidden` 是为了保持车身尺寸 —— 内容层靠 `getBoundingClientRect()` 量落位。
 *
 * ## 内容一律常挂载
 *
 * 非活动标签用 `hidden` 藏起来而**不卸载** —— 终端的 xterm 实例 / scrollback、文件树的
 * 展开状态、编辑器里未保存的内容都只在组件内存里，卸载即灭（`TerminalPanel` 的 cleanup
 * 还会 kill 掉那条 PTY）。这与 `SidePanel` 是同一条约束。
 *
 * ## 标签 key 是身份，不是地址
 *
 * 每颗标签的 key 终生不变（`panel-tabs.ts` 的铁律）。对话标签指向哪条会话由会话功能
 * 自己记录：新对话内容发出第一条消息，只是那颗标签的指向变了 —— key、内容实例、面板现场
 * 都不动。所以这里**没有「替换标签 / 交接现场」的步骤**，只负责布局与内容的稳定挂载。
 *
 * **零标签时本文件直接补一张新对话内容标签**（见 `PanelView` 里那个 effect）—— 三端同一套做法：
 * 没有标签就落在「开始新对话」页。
 *
 * 工具标签（终端 / 文件 / 监控…）不对应任何会话 —— 点 / 关它们都**不该**动
 * `activeConversationId`。判定在 `panel-tabs.ts`（纯函数）。
 */
import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  findShortcutByEvent,
  isShortcutRecording,
  useShortcuts
} from '@fizz/agent-kit/shared/lib/shortcuts'
import { pruneToolTabs } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { prunePluginViewStacks } from '@fizz/agent-kit/shared/lib/plugin-view-stack'
import { useSshTabRestore } from '@fizz/agent-kit/shared/hooks/useSshTabRestore'
import {
  pruneTabReloads,
  subscribeTabReloads,
  tabReloadsVersion,
  tabReloadGen
} from '@/app/layout/tab-reload'
import { useGroupActions } from '@/app/layout/use-panel-actions'
import { collectGroupIds, type PaneNode } from '@fizz/agent-kit/shared/lib/pane-layout'
import type { PanelState } from '@fizz/agent-kit/shared/lib/panel-groups'
import { PanelContentSlot } from '@fizz/agent-kit/shell/layout/panel-view/registry'
import {
  activeTabKey,
  allTabKeys,
  tabOwners,
  usePanelState
} from '@fizz/agent-kit/shared/lib/panel-store'

// ---------------------------------------------------------------------------
// 一个面板组
// ---------------------------------------------------------------------------

function PanelGroupView({ groupId }: { groupId: string }) {
  const { focusGroup } = useGroupActions()

  return (
    <div
      // 点车身 / 空态 → 把这组设为焦点。单标签下通常只有一组，保留它是为了
      // 内容层的事件（按 React 树冒泡）也能同步焦点组。
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
      onPointerDownCapture={() => focusGroup(groupId)}
    >
      {/*
        车身：**只留一个洞**。标签内容不在这里渲染 —— 它由 `PanelContentLayer` 在
        `PanelView` 根部渲染一次，再铺满这块区域（见下面 `PanelContentLayer`）。
        组里自己渲染内容的话，内容换组就会换 React 父节点、实例被卸载重挂，
        终端的 xterm 与 PTY 一起没。

        ⚠️ 这里没有「没有打开的标签」那句空态：零标签时 `PanelView` 会直接补一张
         新对话内容标签，这个车身只在那一帧之前是空的（桌面 / web 的**空组**仍保留那句，
        那边分屏后可能有一格是空的）。
      */}
      <div
        // 验证脚本靠它定位组的车身
        data-panel-body={groupId}
        className="relative min-h-0 flex-1"
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// 内容层：全部标签在 PanelView 根部渲染，再按各组车身矩形摆过去
// ---------------------------------------------------------------------------

/**
 * 标签**内容层**：主区域所有标签的内容在这里（`PanelView` 根部）平铺渲染一次，
 * 每个标签绝对定位铺满内容区。
 *
 * ## 为什么不在组里渲染
 *
 * 内容原来由 `PanelGroupView` 渲染，标签一旦换组，父节点就从「A 组」变成「B 组」，
 * React 卸载重挂 —— `TerminalPanel` 的 cleanup 会把 PTY kill 掉。所以内容必须
 * **始终待在同一个父节点下**，位置只靠坐标变化来表达：全部挂在 `PanelView` 根部。
 * 手机所有组本来就铺满整块（见 `MobilePaneStack`），直接 `absolute inset-0` 即可；
 * 不再用 `ResizeObserver` 量车身的像素矩形回写 state（侧栏 / 抽屉尺寸动画时那会慢一帧）。
 *
 * ## 为什么不是 `createPortal(内容, 车身)`
 *
 * React 19 的 `updatePortal` 里有一句「容器变了就 `createFiberFromPortal` 建新 fiber」
 * 的判定 —— 换组时容器**正是要变**，于是 portal 版会照样重挂，比现在更隐蔽。
 *
 * ## 其余细节
 *
 * - **点内容区要能把这组设为焦点。** 内容层在 DOM 上落在车身里，但 React 树上是
 *   `PanelView` 的子节点 —— 事件按 **React 树**冒泡，不经过组的根节点，所以这里补一份。
 * - 容器型项目的状态门由功能贡献包挂在标签内容上，不套在面板外面：门一旦套在
 *   `PanelView` 外，容器一停就整块面板连标签条一起换成卡片（用户报过）。
 */
function PanelContentLayer({ state }: { state: PanelState }): ReactNode {
  const { focusGroup } = useGroupActions()

  /**
   * 标签「刷新」代号变更的信号（`tab-reload.ts`）。代号本身按标签在下面 map 里读 ——
   * 不能在这里给每个标签挂一个 hook（map 里调 hook 不合法）。
   */
  useSyncExternalStore(subscribeTabReloads, tabReloadsVersion, tabReloadsVersion)

  const owners = tabOwners(state)

  return (
    // 面板根有一圈 `px-2`；内容层与组车身同宽，往里让出同样的水平边距
    <div className="pointer-events-none absolute inset-y-0 inset-x-2 z-0">
      {allTabKeys(state).map((tabKey) => {
        const owner = owners.get(tabKey)
        if (!owner) return null
        return (
          <div
            key={`${tabKey}#${tabReloadGen(tabKey)}`}
            /*
             * ⚠️ 这里是标签内容的宿主。层级恒定 —— 换组只改归属，React 对账看到的是
             * 同一个节点，实例复用、不重挂；只有用户点了那颗「刷新」才通过末尾的刷新代号
             * 强制卸载重挂（见 `tab-reload.ts`）。
             *
             * key 直接用**标签 key**：它是终生不变的身份（`panel-tabs.ts` 的铁律），新对话
             * 内容发出第一条消息只是换了个指向，key 不变 ⇒ `ConversationTab` 不重挂，
             * 右侧面板里的终端 PTY、文件树现场都原样留着。与 web / desktop 同一套。
             */
            className={cn(
              'pointer-events-auto absolute inset-0 overflow-hidden',
              // 非活动标签 `hidden` 而**不卸载**：xterm 实例 / scrollback / 未保存内容只在内存里
              !owner.active && 'hidden'
            )}
            onPointerDownCapture={() => focusGroup(owner.groupId)}
          >
            {/*
              ⚠️ 内容宿主**必须是 flex 列**：`ConversationTab` 的根用 `flex-1`，
              只有父级是 flex 容器时它才有「确定的高度」可言。宿主若只是个块级
              `h-full`，`flex-1` 会被忽略、子级高度退化成 `auto` → 一路撑到内容高度，
              里面那些 `overflow-y-auto` 的滚动容器**永远不会触发滚动**。
            */}
            <div className="flex h-full flex-col">
              {/*
                ⚠️ 容器状态门由功能贡献包在**这里**（每个标签内容各包一层），不能套在整个
                `PanelView` 外面。门只拦「属于那个容器项目」的标签，见功能贡献定义。
              */}
              <PanelContentSlot tabKey={tabKey} active={owner.active} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 布局：所有组铺满整块、只显示焦点组
// ---------------------------------------------------------------------------

/**
 * 手机上的布局树：**所有组铺满整块、只显示焦点组**。
 *
 * 单标签模式（`setSingleTabMode`）下布局通常只有一组，保留这层叠放是为了两个边界：
 * ① 单标签替换到位之前的那一帧；② 老数据里残留的多组。非焦点组的内容若被卸载，
 * 终端 PTY / xterm 滚动缓冲 / 未保存的编辑会跟着没（与 `PanelContentLayer` 的常挂载
 * 约束同一条）。用 `invisible` 而不是 `hidden` 是为了保持车身占位（内容层直接铺满，
 * 不依赖它的矩形）。
 */
function MobilePaneStack({ node }: { node: PaneNode }) {
  const state = usePanelState()
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
      {collectGroupIds(node).map((groupId) => (
        <div
          key={groupId}
          className={cn(
            'absolute inset-0 flex min-h-0 min-w-0',
            groupId !== state.activeGroupId && 'invisible'
          )}
        >
          <PanelGroupView groupId={groupId} />
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 根
// ---------------------------------------------------------------------------

export function PanelView() {
  const state = usePanelState()
  const { closeAndSync } = useGroupActions()

  /**
   * 面板级快捷键「关闭当前标签」（默认 Ctrl / ⌘ + W，可在「设置 → 快捷键」里改）。
   *
   * ## 为什么挂在 `PanelView` 上，而不是 app-shell 的全局分发器
   *
   * 关标签是**面板自己**的事（要读焦点组的活动标签、还要把「当前会话」对齐过去），而
   * app-shell 拿不到这些。`shortcuts.ts` 的 `PANEL_SCOPED_SHORTCUT_ACTIONS` 正是为这种
   * 动作准备的：全局分发器遇到它**直接放行、不拦截**，由面板自己挂的 window 监听处理。
   *
   * ## 挂在 window 而不是面板根节点上
   *
   * 不要求标签条先聚焦 —— 焦点在内容区（会话正文 / 终端）里也该关得掉当前标签。
   * 副作用是要自己多判两件事：
   * - 输入法组合中 / 长按重复不触发（与全局分发同一套判断）；
   * - 设置页正在**录制**快捷键时让路，否则在设置里录 `Ctrl+W` 会顺手把标签关掉
   *   （`isShortcutRecording`，app-shell 通过 `setShortcutRecording` 广播过来）。
   */
  const shortcuts = useShortcuts()
  const closeRef = useRef(closeAndSync)
  closeRef.current = closeAndSync
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || e.repeat) return
      if (isShortcutRecording()) return
      const hit = findShortcutByEvent(shortcuts, e)
      if (!hit || hit.action !== 'close-tab') return
      e.preventDefault()
      e.stopPropagation()
      // 面板空着时没有「当前标签」可关 —— 什么也不做，也不吞按键
      const key = activeTabKey()
      if (key) closeRef.current([key])
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [shortcuts])

  /**
   * 回收工具标签的登记条目（`tool-tabs.ts`）：标签被关掉 / 被 `alignToTabs` 摘掉之后，
   * 那条元数据（工作目录、shell…）就该跟着没了。集中在这里做，是因为「关标签」的路径
   * 不止一条 —— 每条都记得顺手清一次迟早会漏。
   */
  useEffect(() => {
    pruneToolTabs(allTabKeys(state))
    // 插件页内视图栈跟着插件标签回收（被关闭 / 单标签替换后不能留下旧页面和定时器）
    prunePluginViewStacks(allTabKeys(state))
    // 同一次回收里带上「刷新代号」：已关闭标签的代号留着也只是几个 map 条目，但重开同名
    // 标签（`local:1` / `api:<requestId>` 都可能复用 key）会莫名继承上一次的刷新状态
    pruneTabReloads(allTabKeys(state))
  }, [state])
  useSshTabRestore(state)

  return (
    /*
     * `relative` 是内容层的定位基准：内容层 `absolute inset-0` 要正好盖住整个面板区，
     * 而每个标签的落位坐标是相对它的原点算的。
     */
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-2">
      {/* 布局骨架：只画组外壳（空态），车身留成洞 */}
      <MobilePaneStack node={state.layout} />
      {/* 内容层：全部标签在根部渲染一次，再摆到各自组的车身上（见组件注释） */}
      <PanelContentLayer state={state} />
    </div>
  )
}
