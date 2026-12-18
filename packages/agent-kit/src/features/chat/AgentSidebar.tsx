/**
 * 左侧栏：会话 + 已归档（与桌面端的 AgentPanel 同构，只是不做文件树 / 终端）。
 * 工作区就是 Agent 的边界，所以这里也是「权限可见范围」的入口。
 *
 * ## 版式
 *
 * **一个**分区（`SectionShell`），自上而下：
 *
 * 1. 「**会话**」组（`SidebarGroup`，`size="fill"`）：**所有项目的会话平铺成一条时间线**，
 *    按最近更新倒序，**没有项目分组、也不再支持折叠**（头部不是组标签，见下）。
 *    头部从左到右：**搜索框**（按标题筛时间线与归档）、`ListFilter`（打开项目筛选面板，
 *    「所有项目 / 某个项目」，可搜索）、「新对话」（开「创建新任务」页；图标与标签栏那颗
 *    新对话标签同一颗 `MessageSquarePlus`；**筛着某个项目时新任务页直接回填那个项目**）。
 *    每行上方的项目徽标点一下也能直接把列表筛到那个项目（含 worktree 子树）。
 *    **筛选 / 搜索对下面的「已归档」同样生效** —— 两组是同一个列表的两个区段，
 *    口径只有 `sidebar-conversations.ts` 那一份。
 *    **排序**：先置顶时间倒序、再更新时间倒序（置顶只改排序、不另起分组：
 *    会话仍是同一条时间线，行尾图钉钮 + 右键都能钉，见 `sidebar-conversations.ts`）。
 * 2. 「**已归档**」组（默认收起、**仍然可折叠**，`size="half"`）：归档过的会话按归档时间倒序，
 *    行与时间线同构（项目徽标 + 标题 + 时间），点开即看；桌面行尾可取消归档，手机通过
 *    长按菜单归档 / 取消归档。**这一组常驻** —— 一条归档都没有时标题照样在（展开是一句
 *    空态），归档 / 取消归档因此只改条目、不动侧栏布局。
 *    展开后拖它的标题行可以改这一组的高度（拖过之后定高、组内自己滚）。
 *
 * 会话组吃满剩余高度，归档组按内容高度最多占一半；组内自己滚，外层仍留一个滚动容器，
 * 只作窗口过矮时的兜底。
 *
 * ## 会话行的三行版式（照参考图）
 *
 * ① 项目徽标 + 项目名 + 右侧时间 → ② 会话标题**独占一行** → ③ git 位 + 行尾动作（图钉 / 类型图标，
 * 置顶后图钉常显）。
 * 以前「类型图标 + 标题」挤在同一行，标题一长就被图标切掉两个字；
 * 项目名与时间也各自占位又把标题压短。三段拆开之后每一行只回答一件事。
 *
 * 第三行**不是只有 git 仓库才有**：有分支写分支名（等宽），分离头指针 / 远端 / 容器 /
 * 目录不在也各写一句状态，好让同一列的行在竖直方向上对齐（口径只在 `workspace-git-line.ts`
 * 一份，行与悬停详情卡共用）。**不是 git 仓库就整段留空** —— 没有 git 可讲，写一句状态
 * 只是每行重复一次否定；真读不到（普通本地项目还在探测）同样留空，别猜。
 *
 * 字号与配色（2026-12 用户反馈，调过三轮）：标题 **13.5px**（`text-[0.84375rem]`，写 rem
 * 是因为仓库禁止 `text-[Npx]`，不是笔误）—— 14px 略大、13px 略小，取中间那半档；
 * `leading-5` 把行高钉在 20px，字号收半档时行高 / 行距不跟着塌。值写死不走
 * `--fizz-text-scale`：标题只需要「比 11px 的元信息明显大一档」，不跟主题细微缩放。
 * 整行**常态是一档次要灰** —— 项目名 / 时间 / 分支不再各写一份 `text-muted-foreground`，
 * 全跟着行继承；hover / 选中才整行升到 `text-foreground`。别把标题单独写回
 * `text-foreground`：那样「灰色内容、hover 整行变黑」就只剩半行变黑。
 * 灰色只有一档，不要叠 `/70`。时间线与「已归档」共用同一个行组件 —— 别给某一组单独调。
 *
 * 悬停行时从**右侧**弹出详情卡（`ConversationHoverCard`：标题 / 项目 / 分支 / 模型 /
 * 来源）。侧栏窄，模型和来源塞进常态行只会挤掉标题，而它们又都是「看一眼就走」的信息。
 *
 * 动作区与内容组这两个组件在 `shared/components/SidebarGroups`，**主机侧栏用的是同一份**
 * （那边是「新建主机 / 新建分组 / 隧道」+「主机与终端 / 脚本」）—— 改版式改那一份，
 * 别在这里或 `HostsSidebar` 里各写一遍。
 *
 * 组标签的折叠箭头排在名字**后面**、hover / 键盘聚焦才浮现（见 `SectionHeader`）。
 * 顺序是「正在用的东西优先」：会话（时间线）→ 已归档（存量）。折叠只切内容、
 * 不动布局高度，状态只在内存里（见 `SectionHeader` 的 `onToggle`）。
 *
 * ## 为什么不再按项目折叠成树
 *
 * 用户要的是「会话全部展开」：项目树把会话藏在一层可折叠行下面，项目一多就得逐个点开
 * 才能看到自己刚才在聊什么。现在项目只当**筛选条件**（`sidebar-conversations.ts` 里
 * 算范围），不再在侧栏里占行。别再把这个列表按项目重新分组 —— 那会把「一眼看全」
 * 和筛选两件事又拆成两套入口。
 *
 * ## 侧栏不再列项目行（项目动作改走「项目设置」弹窗）
 *
 * 项目徽标已经落在每条会话行上，「看有哪些项目」靠筛选面板就够；再列一整组项目行，
 * 等于把同一条信息画两遍，还占着侧栏最贵的高度。但项目级动作（改名 / worktree /
 * 容器 / 插件 / 导入会话 / 移除工作区）需要一个落点 —— 现在统一收在**会话行右键 →
 * 「项目设置…」**打开的 `WorkspaceSettingsDialog` 里。低频、破坏性大的动作不进高频菜单，
 * 一次误点不该删掉一个项目。
 *
 * 顶部的「选择目录 / 从 Git 导入 / 新建容器型项目」仍然只在**「开始新对话」页的工作区下拉**
 * 里（`ChatPanel` 的 `WorkspaceSelect` → `WorkspacePicker` 的 `actions`），侧栏不设「+」。
 * **唯一的例外是「把目录拖进来」**（只在桌面端出现，见 `handleDrop`）：那是被动接收 ——
 * 不占标签行的图标位、不需要弹窗，用户手边现成的目录拖过来就该是项目。判据是宿主有没有
 * `getPathForFile`，web / mobile 拿不到本机路径，那边自然没有这条路。
 *
 * ## 已归档为什么回到侧栏（与设置里的「历史会话」并存）
 *
 * 归档曾是「只在找回旧会话时才用」的存量数据，所以整组搬进了 设置 →「历史会话」。
 * 现在它回到侧栏底部、**默认收起**：折叠后只占一行组标题，展开才是清单 —— 既不挡
 * 日常的会话时间线，又不用为了「刚才归档的那条」专门进一次设置。设置里那一页仍然保留：
 * 批量清空、按项目分组这些**整理**动作在那边做得开。
 *
 * 底下的 git 告警行走**外壳**的 `footer` 槽（滚动区**外面**，不跟着滚）。
 *
 * 整条侧栏的骨架（外壳 + 分区容器）**由宿主挑**（`shell`：不传时是
 * `shared/components/SidebarScaffold`，与「主机 / 插件面」共用同一份）
 * —— 本文件只填内容。手机壳在 `apps/mobile` 的 `Sidebar.tsx` 里挑另一个外壳
 * （同一个 `SidebarScaffold`，顶上多一行品牌），这里**不判断**自己长在哪一端。
 *
 * ## 顶部那条「工作区」栏已经删掉（别再搬回来）
 *
 * 它当初只有一个用途：给「定时任务 / 刷新列表」两颗**面板级**按钮当底座。那两颗已经
 * 下移到「会话」分区标题栏右侧（操作贴着它所作用的清单，见 `features/hosts/HostsSidebar`），
 * 顶部栏就只剩「工作区」三个字 —— 一块**恒为空白**的 32px 带宽，还占着侧栏最贵的位置。
 * 「定时任务」后来继续下移到**底部状态栏的菜单**（`SidebarMenu`，紧跟命令面板）：它是
 * 全局入口，不该跟着侧栏一起收起。
 * 同理删掉的还有它 `title` 里那句「还没有工作区…」提示：选工作区的入口在对话页输入框
 * 上方，跟这里没关系。
 *
 * ⚠️ 后来**主机侧栏的顶栏也一并删了**（用户要求侧栏长得一样）：那行写的是
 * 面板名（`主机`），但用户点的是活动栏那颗图标，那行字只是把提示词又抄了一遍。
 * 现在**每个侧栏的第一行都是分区标题** —— 骨架里已经没有 `label` 这个东西了，
 * 见 `SidebarScaffold`。当前是哪个工作区也**没有丢**：每行会话的项目徽标就是归属，
 * 筛选面板里还能看到全部项目。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type DragEvent,
  type ReactNode,
} from "react";
import { VirtualList } from '@fizz/agent-kit/shared/components/VirtualList';
import {
  Archive,
  ArchiveRestore,
  Bot,
  Cpu,
  Folder,
  FolderInput,
  GitBranch,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { getAgentHostOrNull } from "@fizz/agent-client/host";
import { Button } from "@fizz/ui/button";
import {
  ContextMenu as ContextMenuRoot,
  ContextMenuContent as DesktopContextMenuContent,
  ContextMenuItem as DesktopContextMenuItem,
  ContextMenuSeparator as DesktopContextMenuSeparator,
  ContextMenuTrigger as DesktopContextMenuTrigger,
} from "@fizz/ui/context-menu";
import {
  ActionDrawer,
  ActionDrawerContent,
  ActionDrawerItem,
  ActionDrawerSeparator,
  ActionDrawerTrigger,
} from "@fizz/ui/action-drawer";
import { Input } from "@fizz/ui/input";
import { SearchField } from "@fizz/ui/search-field";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@fizz/ui/hover-card";
import { GLASS_PANEL_CLASS } from "@fizz/ui/liquid-glass";
import { OpenWorkspaceItems } from "@fizz/agent-kit/features/projects/OpenWorkspaceItems";
import { DeleteConversationDialog } from "@fizz/agent-kit/features/chat/DeleteConversationDialog";
import { selectNewWorkspace } from "@fizz/agent-kit/features/chat/select-new-workspace";
import { ForkDialog } from "@fizz/agent-kit/features/chat/ForkDialog";
import { ConversationRowIcon } from "@fizz/agent-kit/features/chat/ConversationRowIcon";
import { ConversationAcpAgentStack } from "@fizz/agent-kit/features/chat/ConversationAcpAgentStack";
import { ConversationActivityWave } from "@fizz/agent-kit/features/chat/ConversationActivityWave";
import { ConversationHoverCard } from "@fizz/agent-kit/features/chat/ConversationHoverCard";
import { conversationRowMeta } from "@fizz/agent-kit/features/chat/conversation-row-meta";
import { WorkspaceBadge } from "@fizz/agent-kit/features/chat/WorkspaceBadge";
import { SidebarProjectFilter } from "@fizz/agent-kit/features/chat/SidebarProjectFilter";
import {
  gitLineOf,
  type WorkspaceGitInfo,
} from "@fizz/agent-kit/features/chat/workspace-git-line";
import {
  archivedSidebarConversations,
  descendantWorkspaceIds,
  groupWorktreesByParent,
  visibleSidebarConversations,
} from "@fizz/agent-kit/features/chat/sidebar-conversations";
import { Loader } from "@fizz/agent-kit/shared/ai-elements/loader";
import { WorkspaceSettingsDialog } from "@fizz/agent-kit/features/projects/WorkspaceSettingsDialog";
import { GitInstallDialog } from "@fizz/agent-kit/features/projects/GitInstallDialog";
import { IconTip } from "@fizz/agent-kit/shared/components/IconTip";
import {
  SectionContent,
  SectionShell,
} from "@fizz/agent-kit/shared/components/StackedSections";
// 内容组（会话 / 已归档）：与「主机」侧栏共用同一份，见
// `shared/components/SidebarGroups` —— 高度策略（封顶 / 吃剩余）也在那边，这里不再各写一遍。
import {
  SidebarGroup,
  SidebarRowsSkeleton,
} from "@fizz/agent-kit/shared/components/SidebarGroups";
// 侧栏骨架（外壳 + 顶部栏 + 分区容器）：与「主机」共用同一份，
// 见 `shared/components/SidebarScaffold`。本侧栏**不传 `label`** —— 顶部那条
// 「工作区」栏已整条删除，于是它渲染出来就是「没有顶部栏」的那一支。
import { SidebarScaffold } from "@fizz/agent-kit/shared/components/SidebarScaffold";
import { cn } from "@fizz/agent-kit/shared/lib/utils";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { conversationTitle } from "@fizz/agent-kit/shared/lib/conversation-title";
import { relativeTime } from "@fizz/agent-kit/shared/lib/relative-time";
import { firstDroppedDirectoryPath } from "@fizz/agent-kit/shared/lib/dropped-directory";
import { subscribeWorkspaceGitChanged } from "@fizz/agent-kit/shared/lib/workspace-git-changed";
import {
  ROW_ACTION_CLASS,
  ROW_ACTION_REVEAL_CLASS,
} from "@fizz/agent-kit/shared/components/RowAction";
import type { AgentWorkspace } from "@fizz/contracts/agent-api";
import type { ContainerProjectState, ContainerProjectsSnapshot } from "@fizz/contracts/types";
import type { GitStatus } from "@fizz/git";
import { useRecoveringConversations, useRunningConversations } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { useAgentStore } from "@fizz/agent-kit/shared/lib/stores/agent-store";
import { recoveryStatusText } from "@fizz/agent-kit/shared/lib/stores/slices/conversation";
import { initStateClient, subscribeServerEvent, useStateValue } from "@fizz/agent-kit/shared/lib/state-ws";
import {
  getActivity,
  useActivities,
  type ConversationWaiting,
} from "@fizz/agent-kit/shared/lib/conversation-activity";
// 会话行共用的「名字跑马灯 + group/row」（见 shared/components/HoverRevealRow）
import { HoverRevealRow } from "@fizz/agent-kit/shared/components/HoverRevealRow";
// 已去掉 next/image：SPA 下用原生 <img>
// 「定时任务」的落点变过几次：Popover（`TriggersStatusMenu`）→ 下方可折叠分区
// （`TriggersSection`）→ 本侧栏顶部动作 → **现在是底部状态栏菜单里的一项**（`SidebarMenu`，
// 紧跟命令面板，打开主区域的 `triggers:list`）。侧栏 260px 宽只够看名字和开关，改不了
// cron / prompt / 归属项目 —— 那些事都归 `features/tasks/TriggersPanel` 那一页做。
// ⚠️ 这里**不再** import `SidebarTopBar` —— 顶部那条「工作区」栏已整条删除（理由见文件头）。
// 主机 / 插件仍然用它（经由 `SidebarScaffold` 的 `label`），组件本身不动。
/**
 * 外壳拿到的 props：`children` 是分区内容、`footer` 是常驻底行（git 告警），
 * 其余三个是宿主的形态参数 —— 原样转给 `SidebarScaffold` 就行。
 */
export interface AgentSidebarShellProps {
  /** 分区内容（`SectionShell`）：放进外壳的滚动区 */
  children: ReactNode;
  /** 常驻底行（git 告警）；没有告警时是 `false` */
  footer?: ReactNode;
  /** 侧栏宽度（px），见 `AgentSidebar` 的 props */
  width: number;
  /** 手机抽屉开关，见 `AgentSidebar` 的 props */
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
}

/**
 * 默认外壳（桌面 / web）：与「主机 / 插件面」同一条 `SidebarScaffold`，
 * **不带品牌行** —— 那两端的品牌在窗口顶栏，侧栏再画一遍就是重复。
 */
const DefaultShell = ({
  width,
  mobileOpen,
  onMobileOpenChange,
  footer,
  children,
}: AgentSidebarShellProps) => (
  <SidebarScaffold
    width={width}
    mobileOpen={mobileOpen}
    onMobileOpenChange={onMobileOpenChange}
    footer={footer}
  >
    {children}
  </SidebarScaffold>
);

/**
 * 会话行**进出列表**的过渡：高度 `0 ↔ auto`，顺带淡入淡出。
 *
 * 归档 / 取消归档会让一行在两组之间「消失 + 出现」：高度是从行自己身上收回 / 撑开的，
 * 所以下面的行按正常文档流连续上移 / 下移，**不需要 FLIP**（每行一次 `layout` 测量在
 * 流式期间要按 token 重跑，几十行加起来会跟流式抢帧）。
 *
 * 曲线与 `duration-200` 那套组折叠（`SidebarGroups`）同一档，别单独调成弹性的 ——
 * 同一列里两种节奏看着像两个控件在动。
 */

/**
 * 悬停详情卡**首次**弹出的悬停延迟（ms）：指针扫过列表时不该每行都闪一张卡。
 *
 * 只在「卡片凉着」时才等这么久；弹出来过就立刻切（见 `hoverCardWarm`），
 * 否则换行会「先收起 → 再等 450ms 重开」，看着就是卡片闪了一下。
 */
const HOVER_CARD_OPEN_DELAY = 450;

/**
 * 卡片收起来之后仍算「热」的时长（ms）。
 *
 * 换行时是**旧卡先收、新卡再开**（两行各一颗 `HoverCard`），新卡的 `openDelay` 要读到
 * 「热」才会是 0；旧卡一收就把热清掉的话，新卡又得等 450ms。所以留这一段余温接住换行；
 * 真的离开列表超过这么久，才回到「要悬停等一下」的状态，避免扫过列表时到处弹卡。
 */
const HOVER_CARD_WARM_MS = 400;

/** 标题与取消文案只供抽屉使用；桌面仍然保留原生的右键菜单根。 */
function DesktopContextMenu({ children }: { title: string; cancelLabel: string; children: ReactNode }) {
  return <ContextMenuRoot>{children}</ContextMenuRoot>;
}

/** 容器运行态只在项目图标左上角占一个点，具体状态通过悬停提示与无障碍描述提供。 */
const CONTAINER_STATUS_DOT: Record<ContainerProjectState["state"], { label: string; className: string }> = {
  running: { label: "容器运行中", className: "bg-emerald-500" },
  starting: { label: "容器启动中…", className: "bg-amber-500" },
  stopping: { label: "容器正在停止…", className: "bg-amber-500" },
  stopped: { label: "容器已停止", className: "bg-muted-foreground" },
  error: { label: "容器启动失败", className: "bg-destructive" },
};

export function AgentSidebar({
  app,
  onOpenChatView,
  onOpenConversation,
  onDeleteConversation,
  onWorkspaceCreated,
  width,
  mobileOpen,
  onMobileOpenChange,
  onNavigate,
  shell,
  conversationMenu = "context",
}: {
  app: AgentApp;
  /**
   * 打开某个**具体对象**：选中 + 把面板标签落到位 —— 两件事一起做（实现在 `AgentProvider`）。
   *
   * 侧栏刻意只传 id、不自己调 `app.openConversation`：标签激活属于「用户手势」，
   * 各写一半就会不同步（点了侧栏但面板还停在别的标签上）。
   */
  onOpenConversation: (conversationId: string, workspaceId?: string) => void;
  /**
   * 删除会话（会话行 × 确认后）：Provider 包装过 —— 删的是**当前会话**时会把 URL 一并
   * 退回空态（初始页），否则「URL → 状态」effect 会把已删除的 id 当深链再打开一次，
   * 页面停在一个不存在的会话上还报「无会话」。侧栏只管调用，不自己拼导航。
   */
  onDeleteConversation: (conversationId: string) => Promise<boolean>;
  /** 项目设置内创建 / 导入 worktree 后，外壳打开它的初始页。 */
  onWorkspaceCreated: (workspaceId: string) => void;
  /**
   * 切到**空态**的对话视图（初始页）。调用方是「会话」组标题右侧那颗「新对话」
   * 按钮 —— 落点都是
   * **不带任何会话 id** 的空态（调用方刚 openConversation(null)，带旧 id 会被
   * 「URL → 状态」effect 当深链重新打开，把上一个项目的会话拉回来）。
   * 实现见 AppShell。
   */
  onOpenChatView: () => void;
  /** 侧栏宽度（px）：由宿主 AgentApp 持有并持久化。**右缘拖拽条也在 AgentApp**（在折叠外壳外面） */
  width: number;
  /** 手机端抽屉开关（只有抽屉外壳读它）：由 AgentApp 持有（顶栏汉堡按钮切换） */
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  /**
   * 用户**选中**了什么之后调一下（会话行 / 「会话」组标题的「新对话」）。
   * 手机壳用它顺手收起抽屉（`onMobileOpenChange(false)`）；桌面 / web 不传。
   *
   * 侧栏**不自己判断**自己是不是手机形态（早先这里读 `useIsMobile`）：
   * 「选完就收」是外壳的行为，不是内容的行为。
   */
  onNavigate?: () => void;
  /**
   * 外壳：抽屉 / 占位、宽度、顶部品牌行这些**窗口形态**的东西由宿主组织。
   * 本组件只交内容（分区 + git 告警）与弹窗，套在外壳的滚动区里。
   * 不传 = `DefaultShell`（`SidebarScaffold`；品牌在窗口顶栏，侧栏里不再画）。
   * 手机在 `apps/mobile` 的 `Sidebar.tsx` 里挑自己的外壳（多一行品牌区）。
   */
  shell?: ComponentType<AgentSidebarShellProps>;
  /** 由宿主选择形态：手机版会话长按从底部弹抽屉，桌面保留右键菜单。 */
  conversationMenu?: "context" | "drawer";
}) {
  /** 外壳：宿主挑；不传就是桌面 / web 的默认骨架（见 prop 注释） */
  const Shell = shell ?? DefaultShell;
  const ContextMenu = conversationMenu === "drawer" ? ActionDrawer : DesktopContextMenu;
  const ContextMenuTrigger = conversationMenu === "drawer" ? ActionDrawerTrigger : DesktopContextMenuTrigger;
  const ContextMenuContent = conversationMenu === "drawer" ? ActionDrawerContent : DesktopContextMenuContent;
  const ContextMenuItem = conversationMenu === "drawer" ? ActionDrawerItem : DesktopContextMenuItem;
  const ContextMenuSeparator = conversationMenu === "drawer" ? ActionDrawerSeparator : DesktopContextMenuSeparator;
  const t = useT();
  /**
   * 「本连接在跑的会话」单独订阅（不用 `app.runningConversations`）：
   * 外壳投影刻意冻结了这份聚合状态，否则每轮开始 / 结束都会让整棵外壳重渲一次
   * （用户点发送的那一下卡顿就来自这里）。只有侧栏需要它，就只重渲侧栏。
   */
  const runningConversations = useRunningConversations();
  const recoveringConversations = useRecoveringConversations();
  /** 主题色（菜单里选强调色）。就地取用：纯视觉偏好、不进 AppShell 的 prop 链 */
  /** 正在重命名的会话 id（null = 未在编辑） */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  /** 待确认删除的会话（弹窗）：内置只删本地；acp 会话多一个「同时删 agent 侧」复选框 */
  const [pendingDeleteConversation, setPendingDeleteConversation] = useState<
    AgentApp["conversations"][number] | null
  >(null);
  /** 侧栏签出指定会话的完整历史，不受焦点标签影响。 */
  const [forkTarget, setForkTarget] = useState<
    AgentApp["conversations"][number] | null
  >(null);
  /**
   * **项目筛选**：`null` = 所有项目；有值 = 只看这个项目（含它的 worktree 子树）。
   *
   * 会话已经平铺成一条时间线，项目不再是分组、而是这一条筛选条件。只存内存
   * （刷新回到「所有项目」）—— 筛选是临时视角，不该像偏好一样被记住。
   */
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  /**
   * **会话搜索词**：只匹配标题（不匹配项目名 —— 那是筛选的事），大小写不敏感。
   *
   * 与项目筛选同一套作用范围（时间线 + 已归档两个区段一起收窄），只存内存。
   * 头部不再是折叠标签而是这颗搜索框，所以它替代的是原来「会话 (n)」那一行。
   */
  const [searchQuery, setSearchQuery] = useState("");
  /**
   * 会话运行态（服务端事件驱动）整张表。
   *
   * 在组件顶层订阅**一次**，每行渲染时再按 id 取 —— `renderConversationRow` 是普通
   * 渲染函数不是组件，里面不能调 hook（Hook 规则）。
   */
  const activities = useActivities();

  /**
   * 「定位到当前会话」：选中态变化（新建会话 / 从别处切过来）时把会话行滚进可视区。
   *
   * 记一个「待滚动」id：行这一拍可能还没渲染出来（列表还在加载 / 刚切换筛选），
   * 节点出现的那次渲染再滚，滚完即清。「行本来就在可视区」时是 no-op
   * （点行切换不会瞎跳）。
   *
   * ⚠️ 这里**不能换成 `node.scrollIntoView(...)`**（含 `block: 'nearest'`）：它会滚动
   * **所有可滚动祖先、两个轴都滚**。侧栏折叠时，外壳那条 36px 窄条
   * （`overflow-hidden` 只是不画滚动条，它本身仍是滚动容器）里塞的是 260px 宽的侧栏本体
   * —— 一次定位就把窄条横向滚出 24px，`scrollLeft` 一带，同为窄条子节点的「展开」按钮
   * 也跟着左移 24px（「刷新后侧栏刚出来就向左一跳」就是这么来的）。
   * 所以自己按最近边算纵向偏移，只动**纵向** `scrollTop`。
   *
   * 行可能同时被两层容器夹住（会话组内 + 外层列表），所以从行往上逐层补差：
   * **内层先滚，外层再按内层滚完的新位置补**，一次到位。
   */
  const listRef = useRef<HTMLDivElement>(null);
  const pendingScrollRef = useRef<string | null>(null);
  /**
   * 上一次看到的选中会话 id。
   *
   * ⚠️ 不能拿 `pendingScrollRef` 自己当「上次选中」比较：滚完它会被清成 null，
   * 而这段代码每次渲染都跑 —— 下一次任意重渲染都会把同一个会话重新标成「待滚动」。
   * 只在**选中 id 真变了**时才重新排队。
   */
  const lastActiveConversationRef = useRef<string | null>(null);
  if (lastActiveConversationRef.current !== app.activeConversationId) {
    lastActiveConversationRef.current = app.activeConversationId;
    pendingScrollRef.current = app.activeConversationId;
  }
  useEffect(() => {
    const id = pendingScrollRef.current;
    if (!id) return;
    const scroller = listRef.current;
    const node = scroller?.querySelector<HTMLElement>(
      `[data-conversation-id="${CSS.escape(id)}"]`,
    );
    if (!scroller || !node) return;
    pendingScrollRef.current = null;
    // `block: 'nearest'` 的等价物：行在可视区内就不动，越出哪条边就补哪条的差额。
    // 逐层向上（组内滚动容器 → 外层列表），到 `scroller` 为止就停 —— 再往上就是
    // 侧栏外壳那条窄条，横向一跳就是上面说的老 bug。
    for (let el = node.parentElement; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1) {
        const box = el.getBoundingClientRect();
        const row = node.getBoundingClientRect();
        if (row.top < box.top) el.scrollTop += row.top - box.top;
        else if (row.bottom > box.bottom)
          el.scrollTop += row.bottom - box.bottom;
      }
      if (el === scroller) break;
    }
  }, [app.activeConversationId, app.conversations, projectFilter]);

  /**
   * 按工作区归类**未归档**会话，组内按最近更新排序。
   *
   * 会话列表本身已经平铺（`visibleConversations`），这份索引只做**聚合**：
   * 筛选面板里每个项目行尾的会话数。归档的不进这里 —— 筛选面板数的是「还能接着聊的」。
   */
  const byWorkspace = useMemo(() => {
    const map = new Map<string, typeof app.conversations>();
    for (const c of app.conversations) {
      if (c.archivedAt) continue;
      const list = map.get(c.workspaceId) ?? [];
      list.push(c);
      map.set(c.workspaceId, list);
    }
    for (const list of map.values())
      list.sort((a, b) => b.updatedAt - a.updatedAt);
    return map;
  }, [app.conversations]);

  /** 工作区索引：会话行徽标显示所属项目名 */
  const workspaceById = useMemo(
    () => new Map(app.workspaces.map((workspace) => [workspace.id, workspace])),
    [app.workspaces],
  );

  /**
   * 生效中的筛选：用户选的项目如果刚被移除（清单里已经没有了），按「所有项目」处理 ——
   * 否则列表会静默空掉，而筛选按钮还亮着。
   */
  const activeFilter = useMemo(
    () =>
      projectFilter && workspaceById.has(projectFilter) ? projectFilter : null,
    [projectFilter, workspaceById],
  );

  /**
   * 平铺后的会话列表：未归档、按最近更新倒序；筛选时把项目 + worktree 子树一起算进来，
   * 搜索词再按标题收窄（口径在 `sidebar-conversations.ts`，单测在那里）。
   */
  const visibleConversations = useMemo(
    () =>
      visibleSidebarConversations({
        conversations: app.conversations,
        workspaces: app.workspaces,
        filterWorkspaceId: activeFilter,
        query: searchQuery,
      }),
    [app.conversations, app.workspaces, activeFilter, searchQuery],
  );

  /**
   * 已归档的会话：按**归档时间**倒序（最近归档的在前）。
   *
   * 打开一条归档会话**不会**自动把它捞回来 —— 那会让「归档」变成「暂存」。
   * 想让它回到时间线，点行尾的「取消归档」。
   */
  const archivedConversations = useMemo(
    () =>
      archivedSidebarConversations({
        conversations: app.conversations,
        workspaces: app.workspaces,
        // 筛选 / 搜索对两组是同一件事：筛了项目、搜了标题，归档区段也一起收窄
        filterWorkspaceId: activeFilter,
        query: searchQuery,
      }),
    [app.conversations, app.workspaces, activeFilter, searchQuery],
  );

  /**
   * 选中会话落到筛选范围之外（从定时任务 / 历史 / 别处打开）时松掉筛选，
   * 否则「打开了会话却看不见它」。
   *
   * ⚠️ 只在**选中会话 id 变了**时判断：用户点行内徽标把列表筛到另一个项目时，
   * 当前选中会话本来就还在范围外，按「筛选一变就检查」写会立刻把刚设的筛选清掉。
   */
  const lastFilteredActiveRef = useRef<string | null>(null);
  useEffect(() => {
    const id = app.activeConversationId;
    if (!activeFilter) {
      lastFilteredActiveRef.current = id;
      return;
    }
    if (id === lastFilteredActiveRef.current) return;
    lastFilteredActiveRef.current = id;
    if (!id) return;
    const conversation = app.conversations.find((item) => item.id === id);
    if (!conversation) return;
    const scope = descendantWorkspaceIds(activeFilter, app.workspaces);
    if (!scope.has(conversation.workspaceId)) setProjectFilter(null);
  }, [app.activeConversationId, app.conversations, app.workspaces, activeFilter]);

  /**
   * 新建工作区后**自动把侧栏筛到它**。
   *
   * 「加一个工作区」的入口散在三处（侧栏拖拽、命令面板的四条、定时任务表单），
   * 但落点只有一个：`app.workspaces` 里多一条。逐个入口的回调里去设筛选要改五处，
   * 以后加第六个入口又会漏 —— 所以这里只盯清单本身：**比上一份多出来的 id** 就是刚建的。
   *
   * 两个不能省的判断：
   * - 首趟全量刷新不算「新增」：`conversationsLoaded` 之前清单是空的，加载完所有 id 都
   *   是「多出来的」，不挡就会把筛选锁到随便某个项目上。基线在第一次拿到清单时建立，
   *   之后才比较；
   * - 筛选是内存态，用户手动清掉后同一条不会又被设回来（它的 id 已经在基线里了）。
   */
  const knownWorkspacesRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!app.conversationsLoaded) return;
    const ids = new Set(app.workspaces.map((workspace) => workspace.id));
    const known = knownWorkspacesRef.current;
    knownWorkspacesRef.current = ids;
    if (!known) return;
    // 一次刷新里可能多出好几条（极少）：取最后一个 —— 刚建的那条总排在末尾
    let added: string | null = null;
    for (const id of ids) if (!known.has(id)) added = id;
    if (added) setProjectFilter(added);
  }, [app.conversationsLoaded, app.workspaces]);

  /** 「已归档」组默认收起：不找回旧会话时它只占一行组标题 */
  const [archivedOpen, setArchivedOpen] = useState(false);  /**
   * 「已归档」组被拖出来的高度（px）；`undefined` = 没拖过。
   *
   * 没拖过时按内容高度、最多占一半；拖过之后固定成像素值（组内自己滚），差额由上面
   * 吃满剩余高度的会话组吸收。只存内存：与展开态同一口径（刷新回默认）。
   */
  const [archivedHeight, setArchivedHeight] = useState<number | undefined>(undefined);
  /**
   * 「项目设置」弹窗要改的那个项目的 **id**（null = 关着）：入口在会话行右键菜单里。
   *
   * 存 id 而不是对象：改名 / 目录状态都是服务端回包刷新 `app.workspaces` 之后才准，
   * 存快照会让弹窗一直显示旧名字（改完还亮着「保存」）。
   */
  const [workspaceSettingsId, setWorkspaceSettingsId] = useState<string | null>(null);

  /** git 不可用教程弹窗（底栏那颗红色告警图标点开） */
  const [gitDialogOpen, setGitDialogOpen] = useState(false);
  /**
   * 服务端 git 可用性（随全局状态快照下发；默认 available 让连接建立前的空档不误报）。
   * 探测的是服务端机器，git 操作 / 建 worktree 都发生在那边。
   */
  const git = useStateValue<GitStatus>("git", { available: true });
  // 复用服务端状态推送；整条侧栏订阅一次，不为每条会话另开轮询。
  const containerSnapshot = useStateValue<ContainerProjectsSnapshot>("containerProjects", { available: false, projects: [] });
  const containerStates = useMemo(
    () => new Map(containerSnapshot.projects.map((project) => [project.workspaceId, project.state])),
    [containerSnapshot.projects],
  );

  /**
   * 每个项目的 git 事实（行内第三行 + 悬停详情卡）：`Map<工作区 id, WorkspaceGitInfo>`。
   *
   * 三种都记：有分支、分离头指针、不是仓库。「不是仓库」也要落下，否则这一格永远空着、
   * 和别的行对不齐（见 `workspace-git-line.ts`）。
   */
  const [gitInfos, setGitInfos] = useState<Map<string, WorkspaceGitInfo>>(() => new Map());
  /** 已经发过请求的工作区 id：workspaces 快照每次刷新都是新数组，别重复打同一批 */
  const branchRequests = useRef<Set<string>>(new Set());
  /**
   * 每个工作区的**请求代号**：分支切换 / 初始化仓库会连发两次 `git status`，
   * 先发的那次可能后到、把新分支盖回旧值 —— 回包时代号对不上就丢掉。
   */
  const gitRequestSeq = useRef<Map<string, number>>(new Map());
  /** 收到「git 事实变了」时自增，只为把下面那个探测 effect 重新跑一遍 */
  const [gitFactsRevision, setGitFactsRevision] = useState(0);

  /**
   * 让某个项目的 git 事实重新查一遍（真正的值仍以 `git status` 为准，这里只负责失效）。
   *
   * 三个来源共用：面板里换了分支 / 初始化仓库、某个会话跑完一轮（agent 很可能刚切过分支）、
   * 窗口回到前台（在终端 / 外部编辑器里切的，那两条路不发任何事件）。
   */
  const refreshGitFacts = useCallback((workspaceId: string) => {
    // 从「已请求」集合里放回去；顺便抬代号，让还在路上的旧回包作废
    branchRequests.current.delete(workspaceId);
    gitRequestSeq.current.set(
      workspaceId,
      (gitRequestSeq.current.get(workspaceId) ?? 0) + 1,
    );
    setGitFactsRevision((value) => value + 1);
  }, []);

  /**
   * 「源代码管理」面板里换了分支 / 初始化了仓库 → 本项目那一格得重查。
   *
   * 这里的探测按工作区**只取一次**（见下面 effect），没有这条通知，用户在会话页切完
   * 分支回到侧栏看到的还是旧分支名。通知只带工作区 id，真正的值仍以 `git status` 为准。
   */
  useEffect(
    () => subscribeWorkspaceGitChanged(refreshGitFacts),
    [refreshGitFacts],
  );

  /**
   * 一轮对话跑完 → agent 这一轮很可能 checkout / 建了分支，把**那一轮所在项目**重查一次。
   *
   * 以前这里只在「面板里切分支」时才失效，于是让 agent 干完活回来，行里的分支名一直是旧的。
   * 事件只带会话 id，工作区要现读会话清单（`app` 闭包里的那份会过期）。
   */
  useEffect(() => {
    initStateClient();
    return subscribeServerEvent((event) => {
      if (event.type !== "conversation:finished") return;
      const workspaceId = useAgentStore
        .getState()
        .conversations.find((item) => item.id === event.conversationId)?.workspaceId;
      if (workspaceId) refreshGitFacts(workspaceId);
    });
  }, [refreshGitFacts]);

  /**
   * 回到前台补一次：分支也可能是在终端 / 外部编辑器里切的。只重查**当前会话**所在项目
   * —— 一次 focus 一个 `git status`（远端 / 容器项目在下面那个 effect 里本来就跳过）。
   */
  useEffect(() => {
    const wake = (): void => {
      if (document.visibilityState !== "visible") return;
      const state = useAgentStore.getState();
      const workspaceId = state.conversations.find(
        (item) => item.id === state.activeConversationId,
      )?.workspaceId;
      if (workspaceId) refreshGitFacts(workspaceId);
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [refreshGitFacts]);

  /**
   * 详情卡是否「热」着（弹出过、或刚收起来不久）。
   *
   * 卡片仍然是**每行一颗** `HoverCard`（弹层锚点就是那一行，位置由 Base UI 自己算，
   * 不接管 `open`），这里只把「换行要立刻切」落成**延迟参数**：热着的时候 `openDelay`
   * 压到 0（`closeDelay` 本来就恒为 0）—— 旧卡当场收、新卡当场来，不会出现
   * 「先收起 → 再等 450ms 重新弹出」那一段空档。
   *
   * 必须是 state 而不是 ref：延迟是渲染期读的，ref 变了其它行不会重渲染，
   * 指针已经落到下一行时它手里还是旧的 450ms。
   */
  const [hoverCardWarm, setHoverCardWarm] = useState(false);
  /** 「热」状态的到期计时：离开列表后过一小会儿回到需要悬停等待的状态 */
  const hoverCardWarmTimer = useRef<number | null>(null);

  /**
   * 任意一行弹出 / 收起时调：
   * - 弹出 = 热着（并取消上一行排下的「凉下来」）；
   * - 收起 = 留 `HOVER_CARD_WARM_MS` 的余温 —— 换行时旧卡先收、新卡才开，就靠这一段接上。
   */
  const handleHoverCardOpenChange = (open: boolean): void => {
    if (hoverCardWarmTimer.current !== null) {
      window.clearTimeout(hoverCardWarmTimer.current);
      hoverCardWarmTimer.current = null;
    }
    if (open) {
      setHoverCardWarm(true);
      return;
    }
    hoverCardWarmTimer.current = window.setTimeout(() => {
      hoverCardWarmTimer.current = null;
      setHoverCardWarm(false);
    }, HOVER_CARD_WARM_MS);
  };

  /** 侧栏卸载时别留一个回来乱设状态的计时器 */
  useEffect(
    () => () => {
      if (hoverCardWarmTimer.current !== null) window.clearTimeout(hoverCardWarmTimer.current);
    },
    [],
  );

  /**
   * git 事实是**项目级**的（一次 `git status` 只答一个项目），所以按工作区去重、每个取一次：
   * 侧栏挂载 / 新增项目时补齐；返回的三态（分支 / 分离头指针 / 非仓库）都落进 `gitInfos`，
   * 只有请求失败才留空 —— **别猜**一个「main」糊上去。
   *
   * 跳过远端 / 容器 / 目录不在的项目：远端要起 SSH（整条侧栏会一起等），容器项目没有
   * git 概念，目录不在连 status 都跑不通。
   *
   * `gitFactsRevision` 是「面板里改过分支 / 初始化了仓库」的重跑开关：收到通知时对应
   * 工作区已经被放回待取队列，effect 再跑一遍就只补那一个。
   *
   * ⚠️ 依赖只有工作区清单、git 可用性、重跑开关；`app.gitStatus` 是 store 上的稳定方法，
   * `app` 本身每帧都是新对象，不能进依赖数组（见文件头那条前端铁律）。
   */
  useEffect(() => {
    if (!git.available) return;
    // 只取「真有会话的项目」：侧栏不显示的项目没必要为了一行分支去起一次 git 进程
    const used = new Set(app.conversations.map((item) => item.workspaceId));
    for (const workspace of app.workspaces) {
      if (!used.has(workspace.id)) continue;
      if (
        !workspace.path ||
        workspace.remote ||
        workspace.container ||
        workspace.dirMissing
      )
        continue;
      if (branchRequests.current.has(workspace.id)) continue;
      branchRequests.current.add(workspace.id);
      const seq = (gitRequestSeq.current.get(workspace.id) ?? 0) + 1;
      gitRequestSeq.current.set(workspace.id, seq);
      void app.gitStatus(workspace.id)
        .then((status) => {
          // 这个工作区又发过新请求（切了分支 / 又初始化了一次）：旧回包直接丢
          if (gitRequestSeq.current.get(workspace.id) !== seq) return;
          // 三种都记下来：非仓库 / 分离头指针也要在第三行写一句，别让这一格空着
          const info: WorkspaceGitInfo = status.isRepo
            ? status.branch
              ? { kind: "branch", name: status.branch }
              : { kind: "detached" }
            : { kind: "not-repo" };
          setGitInfos((prev) => new Map(prev).set(workspace.id, info));
        })
        .catch(() => {
          /* 读不到（目录刚被移走等）：这一格留空，不打扰用户 */
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.workspaces, app.conversations, git.available, gitFactsRevision]);

  /**
   * 项目清单（只喂给筛选面板：它是「所有项目 / 某个项目」的选项与行尾数字）：
   * **顶层只列普通项目**（非 worktree、有真实目录），worktree 不单独出现 ——
   * 它已经算进父项目的范围（`descendantWorkspaceIds`），再列一遍会让项目数翻倍。
   *
   * 只列绑定了真实目录的工作区：防御历史数据 —— 「仅对话」模式移除前，服务端会自动补建
   * 一个 `path: ''` 的内置工作区，老库里那一行还在，列出来是个点进去什么都干不了的空壳。
   */
  const projects = useMemo(() => {
    const byParent = groupWorktreesByParent(app.workspaces);
    const nested = new Set<string>();
    for (const list of byParent.values())
      for (const child of list) nested.add(child.id);
    const top: AgentWorkspace[] = [];
    for (const w of app.workspaces) {
      if (!w.path) continue;
      if (!w.isWorktree || !nested.has(w.id)) top.push(w);
    }
    return top;
  }, [app.workspaces]);

  /** 每个顶层项目（含 worktree 子树）里未归档的会话数：筛选面板的行尾数字 */
  const conversationCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const project of projects) {
      let total = 0;
      for (const id of descendantWorkspaceIds(project.id, app.workspaces))
        total += byWorkspace.get(id)?.length ?? 0;
      counts.set(project.id, total);
    }
    return counts;
  }, [projects, app.workspaces, byWorkspace]);
   /** 「所有项目」那一行的数字：只数仍登记工作区的未归档会话，与列表显示口径一致。 */
  const totalConversationCount = useMemo(
    () => app.conversations.filter((conversation) =>
      !conversation.archivedAt && workspaceById.has(conversation.workspaceId),
    ).length,
    [app.conversations, workspaceById],
  );

  /**
   * 「把目录拖进侧栏 → 直接登记成项目」。
   *
   * ## 为什么只有桌面端有这条路
   *
   * 工作区登记的是**跑 Agent 那台机器**上的真实路径。浏览器把 `File` 交进来时路径已经被
   * 涂掉了（`webkitRelativePath` 只是相对路径，而且指向**用户那台**机器），拿不到、也不该
   * 拿到。所以判据是「宿主有没有 `getPathForFile`」，与「选本机目录」那条同一个口径
   * —— 不是拿 `platform` 比字符串。
   *
   * ## 为什么这是侧栏唯一的「添加项目」入口
   *
   * 上面那段注释说「加项目归到开始新对话页」，删掉的是那颗**加号按钮**：它要选目录 / 填仓库
   * 地址 / 起容器，得有个页面承载。而拖拽是**被动接收**，不占标签行的图标位、也不需要
   * 任何弹窗 —— 用户手边现成的目录直接拖过来就该是项目，不必先开会话页再拐回来。
   * 别因为「加号删了」把这段一起删掉。
   */
  const getPathForFile = getAgentHostOrNull()?.getPathForFile;
  /**
   * enter / leave 在行与行之间移动时会**成对**触发（每跨一个子元素算一次），只看一个布尔值
   * 会让高亮在拖动过程中疯狂闪。计数归零才算真的离开。
   */
  const dropDepth = useRef(0);
  const [dropReady, setDropReady] = useState(false);

  const handleDragOver = (e: DragEvent<HTMLDivElement>): void => {
    // 只接文件：拖一段选中的文字进来也能触发 dragover，不该点亮落区
    if (!getPathForFile || !e.dataTransfer.types.includes("Files")) return;
    // 不 preventDefault 浏览器就不放行 drop（默认行为是拿文件去导航）
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>): void => {
    if (!getPathForFile || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dropDepth.current += 1;
    if (dropDepth.current === 1) setDropReady(true);
  };

  const handleDragLeave = (): void => {
    if (!getPathForFile) return;
    dropDepth.current = Math.max(0, dropDepth.current - 1);
    if (dropDepth.current === 0) setDropReady(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    if (!getPathForFile) return;
    e.preventDefault();
    dropDepth.current = 0;
    setDropReady(false);

    // 路径必须在这次回调里**同步**取完：`dataTransfer` 出了事件处理就失效了
    const path = firstDroppedDirectoryPath(e.dataTransfer, getPathForFile);
    if (!path) {
      toast.error(t("只能拖入文件夹"));
      return;
    }

    /*
     * 「已经加过」用返回的 id 判：服务端按 `(host, path)` 幂等（大小写不敏感的平台还会折叠
     * 大小写，见 `sameWorkspacePath`），命中既有行时回的是**同一个 id**、不会新增一行 ——
     * 所以不需要（也不该）在前端自己比一遍路径，那个口径永远会和后端差一点。
     */
    const before = new Set(projects.map((p) => p.id));
    void app.addWorkspace({ path }).then((ws) => {
      if (!ws) return;
      if (before.has(ws.id)) {
        toast.info(t("这个目录已经在项目里了"));
        app.selectWorkspace(ws.id);
        return;
      }
      toast.success(t("已添加项目：{name}", { name: ws.name }));
      selectNewWorkspace(app, ws);
    });
  };

  /** desktop 宿主才有「打开目录」能力；web 上右键菜单不显示那一组（也不留孤立分隔线） */
  const canOpenWorkspaceDir = !!getAgentHostOrNull()?.openFileManagerAt;

  /**
    * 一条会话行（「会话」时间线与「已归档」组共用）：**三行**（项目+时间 / 标题 / 分支或模型+图标），
   * 悬停从右侧弹出 `ConversationHoverCard`。
   *
   * `archived` 决定行内信息及「归档 / 取消归档」动作：桌面 hover 行尾按钮，手机只用长按
   * 菜单；两处都直接执行，不再二次确认。归档行的项目徽标不再当筛选入口 —— 时间线里根本
   * 没有归档会话，点了只会看到空列表。
   * 其余交互完全一样：都能点开、都能改名、都能删、都能进「项目设置」。
   */
  const renderConversationRow = (
    conversation: AgentApp["conversations"][number],
    workspaceId: string,
    archived = false,
  ): ReactNode => {
    const activeConversation = conversation.id === app.activeConversationId;
    const renaming = renamingId === conversation.id;
    /**
     * 运行态由**服务端事件**驱动（`lib/conversation-activity.ts`），所以别的会话在跑、
     * 别的会话在等确认，这里照样看得到 —— 不再只反映「本标签页发起的轮次」。
     */
    const activity = getActivity(conversation.id);
    // 「在等用户」优先于「在跑」：等待态在右下角提示，时间位继续显示最近更新时间。
    const waiting = activity.waiting;
    const running =
      !waiting &&
      (activity.running || !!runningConversations[conversation.id]);
    /** 外部 ACP agent 驱动的会话：重新加载会同时重连并同步历史 */
    const isAcp = conversation.backend === "acp";
    /** 行首图标：ACP 会话用它绑定的那个 agent 的品牌图标（预设身份优先，已删除 → Bot） */
    const acpAgent = isAcp
      ? app.acpAgents.find((a) => a.id === conversation.configId)
      : undefined;
    /**
     * 这个会话用过的外部 ACP agent（持久化字段，不遍历消息）：右下角层叠展示。
     * 当前选中的外部 agent 若还没开跑过，也补进展示（末尾 = 最右），免得切换后图标消失。
     * 只有 1 个时仍走原来的右下角身份图标，≥2 个才换成层叠图标。
     */
    const acpAgentsUsed = conversation.acpAgentsUsed ?? [];
    const acpAgentsShown =
      acpAgentsUsed.length === 0
        ? acpAgentsUsed
        : isAcp &&
            conversation.configId &&
            !acpAgentsUsed.includes(conversation.configId)
          ? [...acpAgentsUsed, conversation.configId]
          : acpAgentsUsed;
    const showAcpAgentStack = acpAgentsShown.length > 1;
    /** 与错误重试 / 标签刷新共享恢复状态，避免不同入口交叉重连。 */
    const recoveryPhase = recoveringConversations[conversation.id];
    const reloading = !!recoveryPhase;
    const reloadLabel = t(recoveryStatusText(recoveryPhase ?? null));
    /**
     * 这两种「后台正在忙」都用行首图标槽转圈表示（`ConversationRowIcon` 的 `loading`），
     * 不再各自往行里塞一个独立 spinner。`null` = 没在忙，往下走等确认 / 在跑 / 标题。
     */
    const busyText = reloading
        ? reloadLabel
        : null;
    /*
     * 项目身份：平铺之后每行都要回答「这条会话属于哪儿」。
     * - 已删除工作区的会话在列表筛选阶段隐藏；这里保留缺失项目的防御性兜底；
     * - 点徽标 = 把列表筛到这个项目（再点一次取消），比去顶部的筛选面板快。
     */
    const workspace = workspaceById.get(workspaceId);
    const projectLabel = workspace
      ? workspace.name
      : t("（已删除的项目）");
    const containerState = containerSnapshot.available ? containerStates.get(workspaceId) : undefined;
    const containerStatus = workspace?.container
      ? containerState
        ? CONTAINER_STATUS_DOT[containerState]
        : { label: "容器状态暂不可用", className: "bg-muted-foreground" }
      : null;
    // 提示都锚定项目图标；未查看提示在右上角，容器状态在左上角，避免两点重叠。
    const projectIcon = (
      <span
        data-slot="conversation-project-icon"
        className="relative inline-flex shrink-0"
      >
        {workspace ? (
          <WorkspaceBadge name={workspace.name} iconData={workspace.iconData} />
        ) : (
          <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-muted">
            <Folder className="size-3" />
          </span>
        )}
        {containerStatus && (
          <IconTip label={t(containerStatus.label)}>
            <span
              role="img"
              aria-label={t(containerStatus.label)}
              className={cn("absolute -left-0.5 -top-0.5 z-10 size-1.5 rounded-full", containerStatus.className)}
            />
          </IconTip>
        )}
        {conversation.unseen && (
          <span
            role="img"
            aria-label={t("未查看")}
            title={t("有未查看的内容")}
            className="absolute -right-0.5 -top-0.5 z-10 size-1.5 rounded-full bg-destructive"
          />
        )}
      </span>
    );
    /**
     * 第三行的 git 位（项目级）：分支名 / 分离头指针 / 远端 / 目录不在。
     * 没有 Git 信息时显示会话自己的模型名，再回落到助手身份，不使用全局默认模型。
     */
    const gitLine = gitLineOf(workspace, gitInfos.get(workspaceId), t);
    const rowMeta = conversationRowMeta({ conversation, models: app.models, acpAgents: app.acpAgents, gitLine, t });
    const MetaIcon = rowMeta.kind === "git" ? GitBranch : rowMeta.kind === "model" ? Cpu : Bot;
    return (
      <div
        key={conversation.id}
        // 窗口内行不能从高度 0 入场，否则测量与滚动占位会互相追逐。
        className="overflow-hidden"
      >
        {/*
          `open` 不接管（弹层锚点 / 定位由 Base UI 按这一行算）；只在「已经弹出过」之后
          把延迟压到 0 —— 指针换到另一行时旧卡立刻收、新卡立刻来，看着就是卡片切过去。

          `closeDelay` 恒为 0：留任何一段余量，换行时旧卡都还没走、新卡已经到了，
          两张卡会同时贴在侧栏右缘。
        */}
        <HoverCard
          open={conversationMenu === "drawer" ? false : undefined}
          openDelay={hoverCardWarm ? 0 : HOVER_CARD_OPEN_DELAY}
          closeDelay={0}
          onOpenChange={handleHoverCardOpenChange}
        >
          <ContextMenu title={conversationTitle(conversation.title)} cancelLabel={t("取消")}>
            <HoverCardTrigger asChild>
              <ContextMenuTrigger asChild>
                <HoverRevealRow
                  data-conversation-id={conversation.id}
                  onClick={() => {
                    onOpenConversation(conversation.id, workspaceId);
                    onNavigate?.();
                  }}
                  className={cn(
                    // `relative` / `group/row` 由 `HoverRevealRow` 提供（跑马灯与 hover 态都靠它）。
                    // `px-2` 对齐 shadcn `SidebarMenuButton` 的水平内边距（项目行 / 分组标签同值）
                    "flex cursor-pointer items-center gap-1.5 overflow-hidden rounded-md px-2 py-1.5 text-[0.84375rem] leading-5 transition-colors",
                    // 常态整行是**一档次要灰**（行内元信息不再各自上色，全跟着行继承）：
                    // hover / 选中才整行升到前景色，读起来像「这一行醒了」，也避免标题比
                    // 项目名 / 时间亮出一个层级。灰色只有一档，别叠 `/70` 这类半透明。
                    // 底色走**主题色深浅度**（soft 底、subtle 更强），随用户选的主题色自动变。
                    activeConversation
                      ? "bg-primary-subtle text-foreground"
                      : "text-muted-foreground hover:bg-primary-soft hover:text-foreground",
                  )}
                >
                  {archived ? (
                    /*
                      归档行只留**三个元素**：项目图标 + 会话名 + 右端的时间。
                      右端那一格平时是时间，hover 整行时**原地换成「取消归档」**（和上面时间线
                      行尾图标换归档按钮同一套做法，不多占一格、也不把标题挤短）。
                      分支 / 模型 / 来源这些低频信息收进悬停详情卡（`ConversationHoverCard`）——
                      归档组是「翻旧账」的地方，一行能多看几条。
                    */
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      {projectIcon}
                      {renaming ? (
                        <Input
                          autoFocus
                          value={renameTitle}
                          onChange={(e) => setRenameTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void app.renameConversation(conversation.id, renameTitle);
                              setRenamingId(null);
                            } else if (e.key === "Escape") {
                              setRenamingId(null);
                            }
                          }}
                          onBlur={() => setRenamingId(null)}
                          // 与常态标题同占 20px（含边框），改名不撑高归档行。
                          className="h-5 min-w-0 flex-1 rounded border-primary px-1.5 py-0 text-sm leading-none focus-visible:border-primary"
                        />
                      ) : (
                        <span data-name-text className="h-5 min-w-0 flex-1 truncate leading-5">
                          {conversationTitle(conversation.title)}
                        </span>
                      )}
                      {renaming ? null : (
                        // 桌面 hover / 聚焦时换成取消归档；触摸端始终保留时间，动作在长按菜单中。
                        <span className="relative ml-auto flex h-4 shrink-0 items-center justify-end">
                          <span
                            className={cn(
                              "text-[0.6875rem] tabular-nums transition-opacity",
                              // 与时间线那一格同一个口径：键盘焦点判 `focus-visible`，
                              // 鼠标点过行内按钮（这里是「取消归档」）不该把时间一直藏着。
                              "[@media(hover:hover)]:group-hover/row:opacity-0 [@media(hover:hover)]:group-has-[:focus-visible]/row:opacity-0",
                            )}
                          >
                            {relativeTime(conversation.updatedAt, Date.now(), t)}
                          </span>
                          <button
                            type="button"
                            aria-label={t("取消归档")}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingId(null);
                              void app.archiveConversation(conversation.id, false);
                            }}
                            className={cn(
                              ROW_ACTION_CLASS,
                              ROW_ACTION_REVEAL_CLASS,
                              "absolute top-1/2 right-0 size-5 -translate-y-1/2 flex items-center justify-center",
                              "[@media(hover:none)]:hidden",
                              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              "pointer-events-none group-hover/row:pointer-events-auto focus-visible:pointer-events-auto",
                            )}
                          >
                            <ArchiveRestore className="size-3.5 shrink-0" />
                          </button>
                        </span>
                      )}
                    </div>
                  ) : (
                    /*
                       三行一条（照参考图的版式）：
                       ① 项目 + 时间（运行中时替换成脑电波）；② 会话标题独占一行；③ 分支或模型 + 类型图标（图标靠右）。
                      平铺列表没有项目分组兜底，归属与时间必须落在行自己身上；分支说明「这条会话
                      在哪个工作树里」，模型 / 来源这些低频信息放悬停详情卡（`ConversationHoverCard`）。
                    */
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {/*
                          项目徽标：有项目 = 可点的筛选入口；项目已删除只做展示，
                          用 `<span>` 而不是 `disabled` 按钮 —— 点它应该继续冒泡去打开这条会话。
                        */}
                        {workspace ? (
                          <button
                            type="button"
                            title={t("只看这个项目")}
                            onClick={(e) => {
                              // 点项目徽标只切筛选，不打开这条会话
                              e.stopPropagation();
                              setProjectFilter((current) =>
                                current === workspace.id ? null : workspace.id,
                              );
                            }}
                            className="flex min-w-0 items-center gap-1.5 rounded px-0.5 text-[0.6875rem] transition-colors hover:bg-foreground/5"
                          >
                            {projectIcon}
                            <span className="truncate">{projectLabel}</span>
                          </button>
                        ) : (
                          <span className="flex min-w-0 items-center gap-1.5 px-0.5 text-[0.6875rem]">
                            {projectIcon}
                            <span className="truncate">{projectLabel}</span>
                          </span>
                        )}
                        {/*
                          时间位：平时显示相对时间（运行中换成脑电波）；悬停整行或键盘聚焦时
                          **原地换成**置顶 / 归档按钮（与归档行「时间 → 取消归档」同一套做法，
                          不多占一格、不把项目名挤短）。
                          置顶钮在左、归档钮在右。置顶钮钉住时仍贴最右缘（兼作标记），此时时间
                          左移让出 16px；悬停 / 聚焦时整组左移一格，归档钮在置顶钮右侧淡入。
                        */}
                        <span
                          className={cn(
                            "relative ml-auto flex h-4 min-w-8 shrink-0 items-center justify-end text-[0.6875rem] tabular-nums",
                            // 置顶钮常显占右缘 16px；给时间留出左侧空隙，别压在图标下面。
                            conversation.pinnedAt && "pr-5",
                          )}
                        >
                          <span
                            className={cn(
                              "inline-flex items-center justify-end transition-opacity",
                              // 改名时没有可换的按钮，时间别消失；focus-visible 口径同归档行，
                              // 鼠标点完行内按钮不会把时间一直藏着。
                              !renaming &&
                                "[@media(hover:hover)]:group-hover/row:opacity-0 [@media(hover:hover)]:group-has-[:focus-visible]/row:opacity-0",
                            )}
                          >
                            {running ? (
                              <ConversationActivityWave />
                            ) : (
                              relativeTime(conversation.updatedAt, Date.now(), t)
                            )}
                          </span>
                          {renaming ? null : (
                            <span
                              className={cn(
                                "absolute inset-y-0 flex items-center gap-1 transition-[right]",
                                // 置顶钮常显时贴最右缘；悬停 / 键盘聚焦时整组左移 20px，
                                // 把右缘让给淡入的归档钮（时间此时已淡出，不会打架）。
                                conversation.pinnedAt
                                  ? "-right-5 group-hover/row:right-0 group-has-[:focus-visible]/row:right-0"
                                  : "right-0",
                              )}
                            >
                              {/* 置顶钮在左、归档钮在右。 */}
                              <button
                                type="button"
                                aria-label={conversation.pinnedAt ? t("取消置顶") : t("置顶")}
                                aria-pressed={!!conversation.pinnedAt}
                                title={conversation.pinnedAt ? t("取消置顶") : t("置顶")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingId(null);
                                  void app.pinConversation(
                                    conversation.id,
                                    !conversation.pinnedAt,
                                  );
                                }}
                                className={cn(
                                  // 与归档钮**同一个盒子**：外框 20px（`size-5` + `p-0.5`），
                                  // 再用 `-m-0.5` 把布局占位收成 16px。
                                  // 不复用 `ROW_ACTION_CLASS`：它带触摸端的 `p-1.5`，会把 14px
                                  // 图标顶出盒子（这一颗不在触摸端隐藏，钉住时常显）。
                                  "flex size-5 -m-0.5 shrink-0 items-center justify-center rounded p-0.5 text-muted-foreground transition-[background-color,color,opacity] hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  // 钉住 = 一直可见（兼作标记）；没钉 = 只有 hover / 聚焦才浮现，
                                  // 触摸端没有 hover，统一收进长按菜单（与归档那颗同一个口径）。
                                  conversation.pinnedAt
                                    ? "text-foreground"
                                    : cn(
                                        ROW_ACTION_REVEAL_CLASS,
                                        "pointer-events-none group-hover/row:pointer-events-auto focus-visible:pointer-events-auto [@media(hover:none)]:hidden",
                                      ),
                                )}
                              >
                                <Pin
                                  className={cn(
                                    "size-3.5 shrink-0",
                                    conversation.pinnedAt && "fill-current",
                                  )}
                                />
                              </button>
                              <button
                                type="button"
                                aria-label={t("归档会话")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingId(null);
                                  void app.archiveConversation(conversation.id, true);
                                }}
                                className={cn(
                                  ROW_ACTION_CLASS,
                                  ROW_ACTION_REVEAL_CLASS,
                                  "flex size-5 -m-0.5 shrink-0 items-center justify-center",
                                  "[@media(hover:none)]:hidden",
                                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  // 平时必须 `pointer-events-none`：隐形按钮不能挡住「点行打开会话」。
                                  "pointer-events-none group-hover/row:pointer-events-auto focus-visible:pointer-events-auto",
                                )}
                              >
                                <Archive className="size-3.5 shrink-0" />
                              </button>
                            </span>
                          )}
                        </span>
                      </div>
                      {renaming ? (
                        <Input
                          autoFocus
                          value={renameTitle}
                          onChange={(e) => setRenameTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void app.renameConversation(conversation.id, renameTitle);
                              setRenamingId(null);
                            } else if (e.key === "Escape") {
                              setRenamingId(null);
                            }
                          }}
                          onBlur={() => setRenamingId(null)}
                          // 与标题同占 20px（含边框）；主题色描边标出正在改名的行。
                          className="h-5 min-w-0 rounded border-primary px-1.5 py-0 text-sm leading-none focus-visible:border-primary"
                        />
                      ) : (
                        // `data-name-text`：被挤成省略号时由 `HoverRevealRow` 滑到行尾
                        <span data-name-text className="h-5 min-w-0 truncate leading-5">
                          {conversationTitle(conversation.title)}
                        </span>
                      )}
                      {/*
                        第三行**恒占 20px**（`h-5 leading-5`），不随 git 数据到场而变化。
                        侧栏首次挂载时 `gitInfos` 还是空的（探测在路上）、探测失败的项目永远
                        空着：以前没钉高度，空着时只有行尾图标槽的 16px，分支名一到就变成
                        文字行高 20px —— 整列按「每行 +4px」往下长，滚动位置也跟着跳。
                        钉死之后分支的显示与否只换内容、不改行高。
                        （切功能区不再重挂侧栏，见 `shell/layout/Sidebar.tsx` 的「保持挂载」，
                        所以不会再有「切回来先空一拍」；高度仍要钉住。）
                      */}
                      <div className="flex h-5 min-w-0 items-center gap-1.5 leading-5">
                        {/* Git 信息优先；无 Git 信息时用模型 / 助手填补，完整文本保留在 DOM。 */}
                        <span
                          className="flex min-w-0 items-center gap-1 text-[0.6875rem]"
                          title={rowMeta.text}
                        >
                          <MetaIcon aria-hidden="true" className="size-3 shrink-0" />
                          <span
                            className={cn("min-w-0 truncate", rowMeta.mono && "font-mono")}
                          >
                            {rowMeta.text}
                          </span>
                        </span>
                        {/* 行尾：类型 / 等待状态图标槽 + 用过的外部 ACP agent 层叠条；置顶 / 归档在时间位。 */}
                        <span className="ml-auto flex shrink-0 items-center gap-2">
                          <span className="inline-flex size-4 shrink-0 items-center justify-center">
                            <ConversationRowIcon
                              backend={conversation.backend}
                              acpCommand={acpAgent?.command}
                              acpPreset={acpAgent?.preset}
                              waiting={waiting}
                              running={running}
                              showRunningIndicator={false}
                              showAcpIdentity={!showAcpAgentStack}
                              loading={busyText !== null}
                              loadingLabel={busyText ?? undefined}
                            />
                          </span>
                          {showAcpAgentStack ? (
                            <ConversationAcpAgentStack
                              agentIds={acpAgentsShown}
                              agents={app.acpAgents}
                            />
                          ) : null}
                        </span>
                      </div>
                    </div>
                  )}
  
                </HoverRevealRow>
              </ContextMenuTrigger>
            </HoverCardTrigger>
            {/*
              会话行操作入口：桌面右键菜单 / 手机版长按底部抽屉，共用操作项。
              - 「新建会话」按**这一行的项目**回填新任务页（项目已被移除时不显示 —— 没得回填）；
              - 「打开工作区目录」是项目级动作，但平铺之后会话行才是最常点的地方；
                目录不存在的会话（虚拟工作区 / 已删除项目）不显示这一组，也不留空分隔线；
              - 「项目设置…」是**项目级动作的唯一入口**（改名 / worktree / 容器 / 插件 /
                导入 / 移除）：低频且破坏性大，收进弹窗，不和高频项挤在一张菜单里；
              - 重命名走行内输入（菜单关掉后那行当场切成输入框）；
              - 「置顶 / 取消置顶」只在时间线这一支有：归档区按归档时间排，置顶对它是无意义的排序；
              - 「归档 / 取消归档」直接执行，手机不再在列表放按钮；
               - 所有会话共用「从此签出」；ACP 额外提供重新加载。
            */}
            <ContextMenuContent className="w-48">
              {workspace && (
                <>
                  <ContextMenuItem
                    onSelect={() => {
                      setRenamingId(null);
                      startNewConversationIn(workspace.id);
                    }}
                  >
                    <MessageSquarePlus className="size-4" />
                    {t("新建会话")}
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                </>
              )}
              {conversationMenu === "context" && canOpenWorkspaceDir && workspace && workspace.path && !workspace.remote ? (
                <>
                  <OpenWorkspaceItems path={workspace.path} variant="context" />
                  <ContextMenuSeparator />
                </>
              ) : null}
              {!archived && (
                <ContextMenuItem
                  onSelect={() => {
                    setRenamingId(null);
                    void app.pinConversation(conversation.id, !conversation.pinnedAt);
                  }}
                >
                  {conversation.pinnedAt ? (
                    <PinOff className="size-4" />
                  ) : (
                    <Pin className="size-4" />
                  )}
                  {conversation.pinnedAt ? t("取消置顶") : t("置顶")}
                </ContextMenuItem>
              )}
              <ContextMenuItem
                onSelect={() => {
                  setRenamingId(null);
                  void app.archiveConversation(conversation.id, !archived);
                }}
              >
                {archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
                {archived ? t("取消归档") : t("归档会话")}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                onSelect={() => {
                  setRenamingId(conversation.id);
                  setRenameTitle(conversation.title);
                }}
              >
                <Pencil className="size-4" />
                {t("重命名会话")}
              </ContextMenuItem>
              {/* 项目还在才有设置可改；项目已被移除的会话只剩「打开 / 改名 / 删除」 */}
              {workspace && (
                <ContextMenuItem onSelect={() => setWorkspaceSettingsId(workspace.id)}>
                  <SlidersHorizontal className="size-4" />
                  {t("项目设置")}
                </ContextMenuItem>
              )}
              {isAcp && <ContextMenuSeparator />}
              {isAcp && (
                <ContextMenuItem
                  // 主动重连在空闲时提供；其他恢复入口运行中只取快照并续上直播。
                  disabled={running || !!waiting || reloading}
                  title={t("重新连接 Agent 并同步聊天记录，保留原会话和上下文")}
                  aria-busy={reloading}
                  onSelect={() => {
                    if (useAgentStore.getState().slices[conversation.id]?.recoveryPhase) return;
                    void app
                      .reloadAcpSession(conversation.id)
                      .then((ok) => {
                        if (ok) toast.success(t("已重新加载会话"));
                        else toast.error(t("重新加载会话失败：{error}", {
                          error: useAgentStore.getState().slices[conversation.id]?.error ?? t("未知错误"),
                        }));
                      })
                      .catch((err: unknown) => {
                        toast.error(t("重新加载会话失败：{error}", {
                          error: err instanceof Error ? err.message : String(err),
                        }));
                      });
                  }}
                >
                  {reloading ? (
                    <Loader size={16} className="size-4" />
                  ) : (
                    <RotateCw className="size-4" />
                  )}
                  {reloading ? reloadLabel : t("重新加载会话")}
                </ContextMenuItem>
              )}
              <ContextMenuItem
                disabled={running || !!waiting || reloading}
                onSelect={() => setForkTarget(conversation)}
              >
                <GitBranch className="size-4" />
                {t("从此签出")}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onSelect={() => {
                  setRenamingId(null);
                  setPendingDeleteConversation(conversation);
                }}
              >
                <Trash2 className="size-4" />
                {t("删除会话")}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
          {/*
            悬停详情卡：从行右侧弹出（侧栏窄，塞进行里会把标题挤没）。
            数据都来自这一行自己的会话 + 项目；分支是项目级现值。
            外壳与「模型选择」那颗 Popover 同一套（`GLASS_PANEL_CLASS`）：实色 `--popover`
            底 + 淡描边 + 顶部镜面高光与景深投影，不再用默认的 `--border` 实线细边。
          */}
          <HoverCardContent
            side="right"
            align="start"
            sideOffset={10}
            className={cn(
              "w-72 rounded-xl",
              GLASS_PANEL_CLASS,
              // 卡片不做进出动画：换行时旧卡必须**当场**消失、新卡当场出现。
              // 留着 `data-open:animate-in` / `data-closed:animate-out` 的话，换行会看到
              // 旧卡淡出、新卡淡入两张叠在一起（`!` 是唯一能压掉那两条原始类的办法）。
              "animate-none!",
            )}
          >
            <ConversationHoverCard
              app={app}
              conversation={conversation}
              workspace={workspace}
              gitLine={gitLine}
            />
          </HoverCardContent>
        </HoverCard>
      </div>
    );
  };

  /**
   * 「新对话」：进「创建新任务」页，**不建会话** —— 会话等用户发出第一句时才建
   * （见 `runRound` 里的 `newConversation`）。以前这里直接建，点一下就多一条空会话。
   *
   * 回填哪个项目由调用方给：组标题那颗按当前**筛选条件**，会话行右键菜单按那一行
   * 自己的项目 —— 用户在 A 的某条会话上右键「新建会话」，十有八九是要接着在 A 里干活。
   *
   * ⚠️ `selectWorkspace` 必须在 `onOpenChatView` **之前**调：后者新建的草稿标签按
   * `activeWorkspaceId` 取默认项目（`openNewConversationTab` → `newDraft`），倒过来写
   * 新标签就落到上一个项目上了。
   */
  const startNewConversationIn = (workspaceId: string | null): void => {
    app.selectWorkspace(workspaceId, false);
    app.openConversation(null);
    onOpenChatView();
    onNavigate?.();
  };

  /** 「会话」组标题那颗「新对话」：回填当前筛选到的项目（没筛选 = 不指定） */
  const startNewConversation = (): void => startNewConversationIn(activeFilter);

  /**
   * 会话（**平铺**）：所有项目的未归档会话并成一条时间线，按最近更新倒序。
   *
   * 头部是**搜索 + 筛选 + 新对话**（不是可折叠的组标签）：项目不再是分组、只是筛选条件
   * （`SidebarProjectFilter` 打开「所有项目 / 某个项目」，行内的项目徽标也能一键筛过去），
   * 搜索词按标题再收窄（两个区段同一口径，见 `sidebar-conversations.ts`）。
   *
   * 空着也渲染（否则点完「新对话」看不出东西落在哪儿）；搜索 / 筛选无命中时写
   * 「没有匹配的会话」而不是「还没有会话」—— 后者会让用户以为会话被删了。筛到的项目
   * 本身一条会话都没有时改给一颗「显示全部会话」，一键松掉筛选（见下面空态）。
   */
  const conversationGroup = (
    <SidebarGroup
      // 吃满剩余高度：归档组默认收起，整块高度都留给时间线
      size="fill"
      /*
        这组**不折叠**：传 `header` 就恒展开（见 `SidebarGroup` 的 `header` 注释）。
        头部不是一行标签，而是 [搜索] [筛选项目] [新对话] 三件作用于这份清单的东西：
        搜索 / 筛选决定看哪些会话，新对话从当前这屏（可能已筛到某个项目）开始。
        桌面图标钮保持紧凑；触摸端用 size-8（比 28px 的搜索框略高，换可点面积），
        不再放大整行，和列表留开间距。
        新对话用主区域标签栏那颗标签的同一颗 `MessageSquarePlus`
        （见 `panel-contributions/tab-meta`）：点它出来的就是那条标签。
      */
      header={
        /*
          横向**不加内边距**：这一行要和下面的会话行走同一条「块」边界 —— 行的底色
          （hover / 选中）从容器内缘（8px）铺到内缘，搜索框的底色也必须从 8px 起，
          否则一 hover 就露出两套左右边（差 8px，正是「不 hover 看着对齐、一 hover 就歪」
          的来源）。文字 / 图标仍落在 16px：靠 `SearchField` 壳自己的 `px-2.5` 和按钮
          的 24px 方块居中，别在这里补 `px-2`。
        */
        <div className="mb-1 flex h-9 shrink-0 items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <SearchField
              size="xs"
              // 字号沿用 text-sm，高度取侧栏专用的 28px（不再叠加触摸端高度）。
              className="px-0 py-0"
            >
              <input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={t("搜索会话")}
                aria-label={t("搜索会话")}
              />
            </SearchField>
          </div>
          <SidebarProjectFilter
            value={activeFilter}
            projects={projects}
            totalCount={totalConversationCount}
            countOf={(workspaceId) => conversationCounts.get(workspaceId) ?? 0}
            onChange={setProjectFilter}
            // 没有会话的「空项目」也能从这里进项目设置（移除工作区的唯一入口在那儿）
            onManage={(workspace) => setWorkspaceSettingsId(workspace.id)}
            remoteHostName={(workspace) =>
              app.sshHosts.find((host) => host.id === workspace.remote?.hostId)?.name ?? null
            }
          />
          <button
            type="button"
            aria-label={t("新对话")}
            title={t("新对话")}
            onClick={startNewConversation}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8"
          >
            <MessageSquarePlus className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
          </button>
        </div>
      }
      // 横向 padding 不在这里加：行自己带 `px-2`，容器也带 `px-2`，
      // 这里再叠一层就把行推到 24px、和 16px 的标签文字错开（见下方容器注释）
      className="pb-1"
    >
      {!app.conversationsLoaded && !app.error ? (
        // `variant="conversation"`：骨架按会话行的三行版式（76px）排，别用单行的那套
        <SidebarRowsSkeleton rows={4} variant="conversation" />
      ) : (
        <div className="flex flex-col gap-0.5">
          {/* 只挂载视口附近的行，空态与组容器保持原位。 */}
          <VirtualList items={visibleConversations} estimatedHeight={78}
            activeId={app.activeConversationId}
            // 搜索是逐字符过滤：每敲一个字都滑一次会很吵，输入中只保留「不闪」的即时结果
            animateReorder={!searchQuery.trim()}
            renderItem={(conversation) => renderConversationRow(conversation, conversation.workspaceId)} />
          {visibleConversations.length === 0 && (
            <div className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">
              {/*
                筛到一个**根本没有会话**的项目时，别写「没有匹配的会话」—— 没有搜索词就
                「匹配」不上，用户会以为自己搜错了，真正的原因是他把范围缩到了空项目。
                给一颗「显示全部会话」直接松掉筛选。
              */}
              {activeFilter && conversationCounts.get(activeFilter) === 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setProjectFilter(null)}
                  className="h-7 px-2.5 text-xs"
                >
                  {t("显示全部会话")}
                </Button>
              ) : activeFilter || searchQuery.trim()
                ? t("没有匹配的会话")
                : t("还没有会话")}
            </div>
          )}
        </div>
      )}
    </SidebarGroup>
  );

  /**
   * 已归档（**存量清单**）：按归档时间倒序，行与时间线同构（项目徽标 + 标题 + 时间）。
   *
   * 默认**收起**（展开态只存内存）：不找回旧会话时它只占一行组标题。
   *
   * ⚠️ **这组常驻**，一条归档都没有时也画标题（展开是一句空态）。曾经是「有归档才出现」，
   * 后果是「归档第一条」时侧栏底部凭空多出一行、「取消归档最后一条」时整组连标题一起消失
   * —— 归档 / 取消归档会把布局和滚动位置抖两次，热路径上最不该动的东西偏偏动了。
   * 常驻之后这两个动作只改条目、不动布局（也不动展开态 / 拖出来的高度，组不卸载）。
   *
   * 展开后**标题行就是高度把手**（`resizeSelf`）：上下拖改的是这组自己的高度，拖过之后
   * 固定成像素值、组内自己滚，差额由上面的会话组（`fill`）吸收。
   *
   * 不再按项目分组：归档是「我把它收起来了」的线性记录，按项目再摊一遍反而更难找。
   * 批量清空、按项目整理这些动作在 设置 →「历史会话」（`features/settings/HistoryTab`）。
   */
  const archivedGroup = (
    <SidebarGroup
      title={t("已归档")}
      count={archivedConversations.length}
      alignIndent
      open={archivedOpen}
      onToggle={() => setArchivedOpen((open) => !open)}
      // 内容多高就多高、最多占一半；会话组是 fill，差额由它吸收
      size="half"
      // 拖过标题行之后改成定高（`flex: 0 0 Hpx`），再拖还是这个把手
      height={archivedHeight}
      resizeSelf={setArchivedHeight}
      className="pb-2"
    >
      <div className="flex flex-col gap-0.5">
        <VirtualList items={archivedConversations} estimatedHeight={34} enabled={archivedOpen}
          activeId={app.activeConversationId}
          animateReorder={!searchQuery.trim()}
          renderItem={(conversation) => renderConversationRow(conversation, conversation.workspaceId, true)} />
        {/*
          空态**什么都不画**：组标题常驻（见上面那段注释），展开一个空的归档组就是一片空白，
          比「还没有归档的会话」更干净 —— 那行字本来也只是占位，用户明确要求去掉。
        */}
      </div>
    </SidebarGroup>
  );

  return (
    <>
      {/*
        外壳（手机覆盖抽屉 / 桌面占位 + 宽度 + 遮罩 + 分区容器）由宿主挑（`shell`）：
        不传时是 `DefaultShell`（`SidebarScaffold`，与「主机 / 插件面」共用
        同一份，免得手机抽屉那串类名各抄一遍）；手机在 `apps/mobile` 的 `Sidebar.tsx`
        里拼自己的外壳 —— 它的抽屉连窗口顶栏一起盖住，顶上要补一行品牌。

        ⚠️ 这里原先是一条 `SidebarTopBar`（左边「工作区」三个字），**整条删掉了**
        —— 它最后的用途只是给「定时任务 / 刷新列表」当底座，那两颗已经下移到「项目」分区
        标题栏右侧，于是剩下的是 32px 恒为空白的一条。别再搬回来，理由见文件头。

        顶部也不再补 `pt-2`（原先挂在 `StackedSections` 上）：那是把「头顶没有东西」伪装成
        「头顶有一条看不见的栏」，纯占地方 —— 骨架里就不补。
      */}
      {/*
        **一个**分区装两块内容组：会话时间线 / 已归档清单（外加顶部两颗动作）。
        git 告警走外壳的 `footer` 槽：它**只反映服务端状态**、不属于任何一个列表，
        所以不进分区、也不进那个滚动容器。
      */}
      <Shell
        width={width}
        mobileOpen={mobileOpen}
        onMobileOpenChange={onMobileOpenChange}
        footer={
          /*
            git 不可用告警：它是侧栏底部**唯一**残留的行，所以整行只在告警出现时才渲染
            （`!git.available` 为假时这里传下去的是 `false`，渲染成空）。
            原先这里的「服务器性能监控」卡片与「菜单」按钮都已搬走 —— 监控改成了**底部状态栏**
            右侧的徽标（见 SystemMonitorBadge），菜单也进了那条状态栏（见 StatusBar）；
            两者都整宽常驻、不随功能区切换消失，比挤在「AI Agent」侧栏底部更合适。
            探测的是服务端机器（git 操作 / 建 worktree 都在那边）。
          */
          !git.available && (
            <div className="flex shrink-0 items-center justify-end px-2 py-1.5">
              <IconTip label={t("服务端未检测到 git：点开查看安装教程")}>
                <button
                  type="button"
                  aria-label={t("服务端未检测到 git")}
                  onClick={() => setGitDialogOpen(true)}
                  className="shrink-0 rounded p-1 text-destructive transition-colors hover:bg-destructive/10"
                >
                  <AlertTriangle className="size-4" />
                </button>
              </IconTip>
            </div>
          )
        }
      >
        {/*
          **一个分区**（`SectionShell`）装两块内容组：
          会话（平铺时间线，吃剩余高度）→ 已归档（存量清单，默认收起）。

          ⚠️ 外层仍然必须是 `SectionShell`，**不能换成裸 `div.flex-1`**：它提供的
          `flex: 1 1 0` 内联样式里还带着 `minHeight` 兜底，那是这条链上唯一的高度下限。
          裸 `flex-1 min-h-0` 一旦遇到高度链算不准（`StackedSections` 的 `flex-1`
          没拿到确定高度），会直接塌成 0 —— 表现就是「标题还在、里面的东西全没了」。
        */}
        <SectionShell minHeight={200}>
          <SectionContent>
            {/*
              **外层兜底滚动容器**：会话组的头部（搜索 / 筛选 / 新对话）固定在这条链的
              顶上，从这里往下滚。里面是两块内容组，顺序固定：会话（平铺时间线，吃剩余
              高度）→ 已归档（存量清单，默认收起）。空间够的时候外层根本滚不动；只有窗口
              极矮时这层才兜底滚一次（`docs/lessons/ui.md` §92 坑二：内层必须有高度上限，
              否则两层都「能滚」就成了滚到一半卡住）。

              横向间距**只有容器这一层 `px-2`**（8px）：
              - 组标签由 `SectionHeader` 自己带 `px-2`，文字落在 16px；
              - 行（会话 / 归档 / 空态）也各自带 `px-2`，内容同样落在 16px。
              所以 `SidebarGroup` 的 `className` **只加纵向的 `pb-*`**，绝不能再加
              `px-2` —— 叠上去行就到 24px，和 16px 的标签文字错开 8px。
            */}
            <div
              ref={listRef}
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "relative flex min-h-0 flex-1 flex-col overflow-auto no-scrollbar px-2",
                // 拖目录进来：整块列表区都是落点（归档组收起时也能添加）
                dropReady && "bg-primary-soft ring-1 ring-inset ring-primary",
              )}
            >
              {conversationGroup}
              {archivedGroup}

              {/*
                ⚠️「定时任务」**不在侧栏的清单里、也不在侧栏里留按钮**：入口是底部状态栏
                菜单里的一项（`SidebarMenu`，紧跟命令面板），开主区域的 `triggers:list`
                标签页（CRUD 全在那一页，见 `features/tasks/TriggersPanel`）。
              */}
            </div>
          </SectionContent>

          {/*
            拖拽落点提示：**整块居中**（上下左右都居中），不是贴在列表顶上的一条。

            - 位置：`SectionShell` 本来就是 `relative`，提示挂在它的**内容层之外**（与
              `SectionContent` 同级）居中；别挪进上面那个 `overflow-auto` 容器 ——
              滚动容器里的绝对定位子元素会跟着内容一起滚走，列表一长提示就不在视口里
              了（`sticky top-0` 也只能贴顶，居不了中）。
            - `pointer-events-none`：它盖在列表上方，不能挡住 `dragover` / `drop`
              （拖放的监听挂在下面那个滚动容器上）。
            - 提示只表达「松手就添加」，尺寸仍是一颗紧凑的胶囊；别放大成整块遮罩，
              否则会像「页面被禁用了」。
          */}
          {dropReady && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-3">
              <span className="flex max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs leading-5 text-foreground shadow-sm">
                <FolderInput className="size-3.5 shrink-0 text-muted-foreground" />
                {/*
                  文本**换行、不截断**：窄侧栏里宁可折成两行，也别把「添加为项目」
                  吃掉 —— 这一句就是整个提示的语义，截断了只剩「松开鼠标，把这个目录…」。
                  换行后仍居中（`min-w-0` 让它在 flex 行里能收缩，`text-center` 管行内对齐）。
                */}
                <span className="min-w-0 text-center text-balance">{t("松开鼠标，把这个目录添加为项目")}</span>
              </span>
            </div>
          )}
        </SectionShell>
      </Shell>
      {/* 项目设置：会话行右键 →「项目设置…」（改名 / worktree / 容器 / 插件 / 移除） */}
      <WorkspaceSettingsDialog
        app={app}
        workspace={
          workspaceSettingsId ? workspaceById.get(workspaceSettingsId) ?? null : null
        }
        onOpenChange={(open) => {
          if (!open) setWorkspaceSettingsId(null);
        }}
        onWorkspaceCreated={(workspace) => onWorkspaceCreated(workspace.id)}
        onImported={(ids, workspaceId) => {
          const last = ids[ids.length - 1];
          if (last) onOpenConversation(last, workspaceId);
        }}
      />

      {/* git 不可用教程：底栏那颗红色告警图标点开 */}
      <GitInstallDialog
        open={gitDialogOpen}
        onOpenChange={setGitDialogOpen}
        status={git.available ? null : git}
      />

      {/* 删除会话确认弹窗：内置只删本地；acp 会话多一个「同时删除 agent 侧会话」复选框 */}
      <DeleteConversationDialog
        app={app}
        conversation={pendingDeleteConversation}
        onCancel={() => setPendingDeleteConversation(null)}
        onConfirm={async (conversation) => {
          // 删除比较慢：等接口真的成功再关弹窗（期间按钮转圈）；
          // 失败就留在弹窗里，别让用户以为删掉了
          const ok = await onDeleteConversation(conversation.id);
          if (ok) setPendingDeleteConversation(null);
          return ok;
        }}
      />

      <ForkDialog
        app={app}
        conversationId={forkTarget?.id}
        open={forkTarget !== null}
        onOpenChange={(o) => {
          if (!o) setForkTarget(null);
        }}
      />

    </>
  );
}
