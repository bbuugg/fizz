"use client";

/**
 * 主区域的多标签面板：**可拖拽 / 分离 / 分组**（类 VS Code 的编辑器区）。
 *
 * ## 状态从哪来
 *
 * 布局与分组状态全在 `panel-store.ts`（模块级 + `useSyncExternalStore`），本文件只**读**
 * 它、把用户手势翻译成 store 的调用。组件里**不手改布局树** —— 所有结构变更都走
 * `lib/panel-groups.ts` 的纯函数（它们自带 `verifyLayout` 自检）。
 *
 * ## 三个概念的分工（这是与参考实现最本质的区别）
 *
 * - `layout`（`lib/pane-layout.ts`）：**纯几何**。一棵 N 叉树，叶子只记 `groupId`，
 *   分隔节点按 `sizes` 权重排布子节点。它回答「哪一块在哪、多大」，**不回答**「哪一块里有谁」。
 * - `groups`（`lib/panel-groups.ts`）：**内容归属**。`Record<groupId, {tabIds, activeTabId}>`。
 * - 标签集合 = 各 `groups` 里 `tabIds` 的并集。**没有第二份「打开的标签列表」**。
 *
 * 参考实现（dogi）把这三样拆成 `panelTabs[]` + `groups{}` + `layout` 三份数据，每次拖拽
 * 都要在三处各改一遍，于是逼出一堆记账（`leafId` 命中判定、`splitOff` 单列入口、`verify`
 * 安全网、`registerCloseHost` 确认总线）。这里只有一份状态，纯函数负责不变量。
 *
 * ## 拖拽落区（照搬 dogi 的模型，见 `lib/dnd-context.ts`）
 *
 * - **标签条上**：按指针在目标标签上的水平相对位置分三档 —— 两侧各 25% = 插到它前 / 后，
 *   中间 50% = 并入它所属的组。
 * - **组车身**：按指针在整组矩形里的相对位置分五档 —— 四边各 1/4 = 向那一侧分屏，
 *   中间 = 并入该组。
 *
 * ## 标签 key 是身份，不是地址
 *
 * 每颗标签的 key 终生不变（`panel-tabs.ts` 的铁律）。对话标签指向哪条会话由会话功能
 * 自己记录：「新对话」内容发出第一条消息，只是那颗标签的指向从「没有」变成那条会话 ——
 * key、位置、焦点、内容实例都不动。所以这里**没有任何「替换标签 / 交接现场」的步骤**，
 * 只有布局壳层需要响应的标签状态变化。
 *
 * 工具标签（终端 / 文件 / 监控…）不对应任何会话 —— 点 / 关 / 拖它们都**不该**动
 * `activeConversationId`。判定在 `panel-tabs.ts`（纯函数）。
 *
 * ## 内容一律常挂载
 *
 * 非活动标签用 `hidden` 藏起来而**不卸载** —— 终端的 xterm 实例 / scrollback、文件树的
 * 展开状态、编辑器里未保存的内容都只在组件内存里，卸载即灭（`TerminalPanel` 的 cleanup
 * 还会 kill 掉那条 PTY）。这与 `SidePanel` 是同一条约束。
 */
import {
  useEffect,
  memo,
  useRef,
} from 'react'
import { findShortcutByEvent, isShortcutRecording, useShortcuts } from '@fizz/agent-kit/shared/lib/shortcuts'
import { pruneToolTabs } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { useSshTabRestore } from '@fizz/agent-kit/shared/hooks/useSshTabRestore'
import { pruneTabReloads } from './tab-reload'
import {
  activeTabKey,
  allTabKeys,
  closeTabs,
  openTabKeys,
  usePanelState,
} from '@fizz/agent-kit/shared/lib/panel-store'
import { useGroupActions } from './panel-view/group-actions'
import { PanelContentLayer } from './panel-view/PanelContentLayer'
import { PaneNodeView } from './panel-view/PaneNodeView'

export const PanelView = memo(function PanelView() {
  const state = usePanelState()
  const { closeAndSync } = useGroupActions()

  /**
   * 面板级快捷键「关闭当前标签」（默认 Ctrl / ⌘ + W，可在「设置 → 快捷键」里改）。
   *
   * ## 为什么挂在 `PanelView` 上，而不是 app-shell 的全局分发器
   *
   * 关标签是**面板自己**的事（要读焦点组的活动标签、还要把「当前会话」对齐过去），而
   * app-shell 拿不到这些。`shortcuts.ts` 的 `PANEL_SCOPED_SHORTCUT_ACTIONS` 正是为这种
   * 动作准备的：全局分发器遇到它**直接放行、不拦截**（否则会先在捕获阶段把按键吃掉，这里
   * 永远收不到），由面板自己挂的 window 监听处理。副作用正好是想要的 —— 面板没挂出来时
   * 这组按键完全不被应用占用。
   *
   * ## 挂在 window 而不是面板根节点上
   *
   * 跟 `GitPanel` 的推送快捷键同一套理由：不要求标签条先聚焦 —— 焦点在内容区（会话正文 /
   * 终端）里也该关得掉当前标签。副作用是要自己多判两件事：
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
   * 那条元数据（工作目录、shell…）就该跟着没了。
   *
   * 集中在这里做，是因为「关标签」的路径不止一条（标签上的 ×、右键的关闭其他 / 左侧 /
   * 右侧 / 整个组、`alignToTabs` 的批量对齐）—— 每条都记得顺手清一次迟早会漏。
   */
  useEffect(() => {
    pruneToolTabs(allTabKeys(state))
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
    <div data-panel-root className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-md max-md:rounded-lg">
      {/* 布局骨架：只画组外壳（标签条 / 空态 / 落区），车身留成洞 */}
      <PaneNodeView node={state.layout} />
      {/* 内容层：全部标签在根部渲染一次，再摆到各自组的车身上（见组件注释） */}
      <PanelContentLayer state={state} />
    </div>
  )
})
