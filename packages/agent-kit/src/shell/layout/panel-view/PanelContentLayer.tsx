"use client";

import {
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useDragLayer } from 'react-dnd'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { subscribeTabReloads, tabReloadsVersion, tabReloadGen } from '../tab-reload';
import { PANEL_TAB_TYPE } from '@fizz/agent-kit/shared/lib/dnd-context'
import type { PanelState } from '@fizz/agent-kit/shared/lib/panel-groups'
import { allTabKeys, tabOwners } from '@fizz/agent-kit/shared/lib/panel-store';
import { paneGroupEdges, paneGroupRects } from '@fizz/agent-kit/shared/lib/pane-layout'
import { HeaderLayoutContext } from '../WorkspaceLayout'
import { useGroupActions } from './group-actions'
import { PanelContentSlot } from './registry'

/**
 * 标签**内容层**：主区域所有标签的内容在这里（`PanelView` 根部）平铺渲染一次，
 * 每个标签绝对定位到它所属组的车身矩形上。
 *
 * ## 为什么不在组里渲染
 *
 * 用户报的 bug：在同一个组里开两条终端，把其中一条拆到旁边 —— 两条终端都重开了一遍，
 * 输出清空、正在跑的程序被杀。根因不是「拆分」这个动作，而是**内容换了 React 父节点**：
 * 内容原来由 `PanelGroupView` 渲染，标签一旦换组（被拆走 / 拖到别的组），
 * 父节点就从「A 组」变成「B 组」，React 卸载重挂 —— `TerminalPanel` 的 cleanup 会把
 * PTY kill 掉。
 *
 * 所以内容必须**始终待在同一个父节点下**，位置只靠坐标变化来表达。于是：
 * 内容全挂在 `PanelView` 根部（这个扁平列表），标签换组 = 换一组百分比坐标，
 * React 看到的是同一个 key、同一层级的同一个节点 ⇒ **实例原样保留**。
 *
 * ## 为什么不是 `createPortal(内容, 车身)`
 *
 * React 19 的 `updatePortal` 里有一句「容器变了就 `createFiberFromPortal` 建新 fiber」
 * 的判定（原文抄在 `panel-bodies.ts` 的文件头）—— 标签换组时容器**正是要变**，
 * 于是 portal 版会照样重挂，比现在更隐蔽。详见 `panel-bodies.ts`。
 *
 * ## 落位用百分比，不量像素
 *
 * 分栏树 `sizes` 直接当 flexGrow 用、分隔条有负 margin 抵消占位，所以每组的区域就是
 * 布局树里的比例。内容槽按 `paneGroupRects` 写 CSS 百分比（`top/height` 再让出该组
 * 标题栏高度），容器尺寸变化（切换左侧栏的 CSS 宽度动画、窗口缩放、最大化过渡）时
 * 由浏览器同帧重算。以前靠 `ResizeObserver` 量车身像素再回写 React state，侧栏宽度
 * 动画期间内容槽永远慢一帧，右侧不管是什么标签都会「先变宽 / 变窄再回弹」。
 *
 * ## 其余必须守住的细节
 *
 * 1. **拖动面板标签时必须把内容层让开（`pointer-events: none`）。**
 *    react-dnd 的 HTML5 后端是把 `dragenter/dragover/drop` 监听**挂在落区节点自己身上**的
 *    （`connectDropTarget` 里 `node.addEventListener(...)`），靠原生冒泡到达。内容层压在
 *    车身之上，如果它成了指针下的命中目标，那些事件就再也冒泡不到车身 —— 落区高亮与
 *    分屏全都失灵。让开之后指针下就是车身本身，与「内容不在这一层」时完全一致。
 * 2. **点内容区要能把这组设为焦点。** 内容层在 DOM 上落在车身里，但 React 树上是
 *    `PanelView` 的子节点 —— 事件按 **React 树**冒泡，不经过组的根节点，所以
 *    `PanelGroupView` 上那个 `onPointerDownCapture` 收不到。这里补一份。
 * 3. 容器型项目的状态门由功能贡献包在单个标签内容上，不能套在整个面板外；
 *    否则容器一停就会连标签条一起遮掉，用户无法切换其他标签。
 */
export function PanelContentLayer({ state }: { state: PanelState }): ReactNode {
  const { focusGroup } = useGroupActions()
  const { integrated } = useContext(HeaderLayoutContext)
  const groupRects = useMemo(() => paneGroupRects(state.layout), [state.layout])
  const groupEdges = useMemo(() => paneGroupEdges(state.layout), [state.layout])

  /**
   * 标签「刷新」代号变更的信号（`tab-reload.ts`）。代号本身按标签在下面 map 里读 ——
   * 不能在这里给每个标签挂一个 hook（map 里调 hook 不合法）。
   */
  useSyncExternalStore(subscribeTabReloads, tabReloadsVersion, tabReloadsVersion)

  /*
   * 面板标签拖拽中：把内容层让开，让原生 drag* 事件落到车身身上（见上面第 1 条）。
   * `useDragLayer` 读的是全局 monitor，与具体是哪个标签 / 哪组在拖无关。
   */
  const draggingTab = useDragLayer(
    (monitor) => monitor.isDragging() && monitor.getItemType() === PANEL_TAB_TYPE
  )

  const owners = tabOwners(state)

  return (
    <div className="pointer-events-none absolute inset-0 z-0">
      {allTabKeys(state).map((tabKey) => {
        const owner = owners.get(tabKey)
        const region = owner ? groupRects[owner.groupId] : undefined
        if (!owner || !region) return null
        const headerHeight =
          groupEdges[owner.groupId]?.touchesTop && integrated
            ? 'var(--app-titlebar-height)'
            : '36px'
        return (
          <div
            key={`${tabKey}#${tabReloadGen(tabKey)}`}
            /*
             * 拖拽中把整棵内容子树设为 `inert`：内容里有些后代（侧栏面板内容槽、浮层按钮、
             * 终端悬浮条）带内联或类名 `pointer-events: auto`，会盖过父级的 `pointer-events-none`
             * 重新成为命中目标 —— 原生 drag 事件落在它们身上就冒泡不到底下的组车身，
             * 于是拖到侧栏面板上时落区提示消失、无法分栏。`inert` 会连同后代一起退出命中测试。
             */
            inert={draggingTab}
            /*
             * ⚠️ 这里是标签内容的宿主。层级恒定 —— 标签换组只改下面这组坐标，React 对账
             * 看到的是同一个节点，实例复用、不重挂；只有用户点了那颗「刷新」才通过末尾的
             * 刷新代号强制卸载重挂（见 `tab-reload.ts`）。
             *
             * key 直接用**标签 key**：它是终生不变的身份（`panel-tabs.ts` 的铁律），新对话内容
             * 标签发出第一条消息只是换了个指向，key 不变 ⇒ `ConversationTab` 不重挂，
             * 右侧面板里的终端 PTY、文件树展开状态（都只在组件内存里）原样留着。
             */
            style={{
              left: `${region.left * 100}%`,
              top: `calc(${region.top * 100}% + ${headerHeight})`,
              width: `${region.width * 100}%`,
              height: `calc(${region.height * 100}% - ${headerHeight})`
            }}
            className={cn(
              'absolute overflow-hidden',
              // 拖拽中让开指针（见上面第 3 条）；用三元而不是叠加类名，避免优先级歧义
              draggingTab ? 'pointer-events-none' : 'pointer-events-auto',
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
              （与 dogi `PanelView` 的注释同一条约束，踩过两次了。）
            */}
            <div className="flex h-full flex-col">
              <PanelContentSlot tabKey={tabKey} active={owner.active} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 布局树递归
// ---------------------------------------------------------------------------
