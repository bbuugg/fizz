"use client";

/**
 * 「主机」功能区的侧边栏：**主机清单 + 本地终端**（外加脚本的入口）。
 *
 * 从设置页的「SSH 主机」搬过来的（配置表单见 `HostDialog`）—— 主机从「一条设置项」
 * 升格成一个功能区，因为它是**每天都在用**的东西：连着看日志、传文件、跑命令，
 * 不该每次都要「打开设置 → SSH 主机 → 再去命令面板」。
 *
 * ## 版式（与 AI Agent 侧栏同构）
 *
 * 整条侧栏的骨架（外壳宽度 / 手机抽屉 + 分区容器）交给
 * `shared/components/SidebarScaffold`，三个功能区侧栏共用同一份；这里只声明内容。
 *
 * **一个**分区（`SectionShell`），顶部是**搜索行**（`SidebarGroup` 的 `header`）：
 * 搜索框吃剩余宽度，右侧两颗 `size-6` 图标钮 —— 新建（下拉选「主机 / 分组」）与
 * 更多（下拉收起隧道、脚本、已信任主机密钥，让搜索框留出更多宽度）。
 * 与 AI Agent 侧栏的「搜索 + 筛选 + 新对话」逐像素同构，切过去文字不会左右挪。
 *
 * 下面就是主机 / 终端的分组树（组内自己滚，外层只在窗口过矮时兜底滚一次）。
 * 传了 `header` 的组**不折叠**：顶部搜索行常驻，藏起来只会让人以为主机没了。
 *
 * 搜索按**名称**过滤（主机 / 终端名 + 分组名），口径见 `host-search.ts`：分组名命中 =
 * 整棵子树保留，条目名命中 = 保留祖先链，搜索期间强制展开、并禁掉拖拽（落点按完整清单算，
 * 与眼前筛过的列表对不上）。
 *
 * ## 脚本已经搬去主区域了
 *
 * 它原先是下面那块可折叠组，260px 宽只塞得下名字 + 一颗「运行」，描述 / 正文 /
 * 分组层级全看不见。现在它是主区域的**单例标签页**（`features/scripts/ScriptsPanel`，
 * 由 `openScriptsTab()` 打开），入口是搜索行右侧那颗「脚本」图标。
 *
 * 它仍从这条侧栏进（而不是占一个独立的功能区图标）：用的场景就是「连主机之前先挑一段
 * 命令」，入口贴着主机清单才顺手；但脚本本身横跨所有主机（同一段命令可以选任意机器跑），
 * 所以清单归主区域那一页管。
 *
 * 分区的「收起 / 关闭侧栏」按钮也不出现在这条侧栏里（收起 / 展开走活动栏那颗当前功能区的
 * 图标，手机另有遮罩可点，见 `ActivityBar`）。
 *
 * ## 分组展开 / 收起是**高度过渡**
 *
 * 子树始终挂载，外层 `grid-template-rows` 在 `0fr` / `1fr` 之间过渡（见 `TREE_COLLAPSE`）：
 * 条件渲染（`{expanded && <div>}`）是「整块出现 / 消失」，没有动画；`max-height` 又因为
 * 内容高度不定，写死上限会让动画在中段停住。收起时挂 `inert`，内容不会被 Tab 到。
 *
 * 展开态只在内存里（刷新回默认收起）。
 *
 * ## 两类条目，同一份清单
 *
 * - **SSH 主机**：点一行 = 在主区域开一个到它的终端标签（`host:<id>#<seq>`，**可多开**：
 *   同一台机器再点一次就再开一条，方便同时看好几条链路）；
 * - **本地终端**：清单里存的是「常用的本机终端」（shell / 启动参数 / 启动后自动命令），
 *   点一行 = 按那份配置开一条本机终端标签（`local:<n>`，每次都是新的一条）。
 *
 * 两者的落点都是**主区域的内容标签**，不是右侧面板 —— 打开动作由
 * `app/layout/tool-tabs.ts` 完成，`useEnsureChatView()` 负责先把用户切到
 * 会渲染面板的**对话视图**上（面板只在对话视图渲染）。
 *
 * 新增 / 编辑统一走 `HostDialog`（顶部 Tab 选「本地终端 / SSH」；编辑时不显示 Tab —— 类型不可改）。
 *
 * ## 分组树（与「脚本」同一套）
 *
 * 主机与终端按**多级分组树**排列，两类条目**共用同一套分组** —— 它们本来就同列在侧栏，
 * 分两套只会让「本机终端放不进任何分组」。树模型与拖拽落点的纯逻辑跟脚本
 * 面板共用（`shared/lib/group-tree.ts` + `shared/lib/group-dnd.tsx`），别在这里另写一份。
 *
 * - 未分组的主机平铺在**树之后**（与脚本面板同款：先分组、后散条目）；
 * - 右键：分组行是「添加 / 新建子分组 / 移动到… / 重命名 / 删除分组」，主机行是
 *   「连接 / SFTP / 隧道 / 编辑 / 复制 / 移出分组 / 删除」；
 * - 拖拽：主机可跨组拖、可在组内排序，拖到清单末尾的「移出分组」落区（拖组内条目时才展开）
 *   或任意未分组主机上 = 移出分组；分组可拖（**整棵子树一起走**）并可改层级；
 * - 折叠 / 展开：整行可点，箭头在**名字右侧**（hover 才浮现，与 AI Agent 侧栏的工作区行
 *   同一套），空分组不参与折叠；
 * - 渲染是**递归**的（`renderGroupNode`），不是拍平成一维数组再按 `depth` 缩进：每层子树
 *   套一个 `SUB_TREE`（缩进 + **左侧一条竖线**），层级靠 DOM 嵌套累积 —— 只有缩进的话，
 *   多级分组看起来只是「文字往右挪」，看不出谁挂在谁下面；
 * - 删分组弹二次确认，**组内有条目时**多一个「同时删除组内主机 / 终端」勾选项 ——
 *   不勾就只删分组，组内条目上移一级（顶级分组则回到未分组）。
 *
 * 所有改动都走 `app.arrangeHosts` / `saveHostGroup` / `deleteHostGroup`：分组顺序 + 条目归属
 * **一次提交**，不留中间态；这三个动作**不刷全量列表**（拖拽是高频动作，见 `server-lists.ts`
 * 的 `withHostTree`）。
 *
 * ## 每行只有一行
 *
 * 行里只放「图标 + 名称」：连接信息（`user@host:port`）与跳板标注**不上列表** ——
 * 侧栏本来就窄，两行会把清单撑得又高又碎，而点开标签后标题栏里就有完整连接信息，
 * 要核对地址看行的悬停提示即可。
 *
 * ## 行内动作
 *
 * 编辑 / 复制 / 删除收在行的**右侧浮层**里（hover 才浮现）—— 与 AI Agent 侧栏的会话行同一套做法：
 * 侧栏本来就窄，常驻按钮会把主机名挤没。
 *
 * 原来的「测试连接」按钮已移除：它只是探一次连通性（连上即断、不改状态），而真要连的时候
 * 点一下行就有结果，为它多留一颗按钮不值得（服务端那条路由也一并删了）。
 */
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { useDrag, useDragLayer, useDrop } from 'react-dnd'
import {
  ChevronRight,
  Cloud,
  Copy,
  FileCode2,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  KeyRound,
  MoreHorizontal,
  Network,
  Pencil,
  Plus,
  Server,
  SquareTerminal,
  Trash2
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Checkbox } from '@fizz/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import { TrustedHostKeysDialog } from '@fizz/agent-kit/features/hosts/TrustedHostKeysDialog'
import { SidebarScaffold } from '@fizz/agent-kit/shared/components/SidebarScaffold'
import { SearchField } from '@fizz/ui/search-field'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { SectionContent, SectionShell } from '@fizz/agent-kit/shared/components/StackedSections'
// 内容组：与 AI Agent 侧栏共用同一份（高度策略、折叠过渡都在那边）
import { SidebarGroup, SidebarRowsSkeleton } from '@fizz/agent-kit/shared/components/SidebarGroups'
import { filterHostTree } from '@fizz/agent-kit/features/hosts/host-search'
import {
  openHostTab,
  openLocalTerminalTab,
  openScriptsTab,
  openSftpTab,
  openTunnelTab
} from '@fizz/agent-kit/shared/lib/tool-tabs'
import { HostDialog } from '@fizz/agent-kit/features/hosts/HostDialog'
import { hostSummary } from '@fizz/agent-kit/features/hosts/host-format'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { ROW_ACTION_CLASS } from '@fizz/agent-kit/shared/components/RowAction'
import { resetTruncatedName, revealTruncatedName } from '@fizz/agent-kit/shared/lib/hover-reveal'
import { treeIndent } from '@fizz/agent-kit/shared/lib/tree-indent'
import {
  buildGroupTree,
  collectUngrouped,
  countSubtreeItems,
  flattenBlocks,
  moveGroup,
  subtreeOf,
  type GroupNode
} from '@fizz/agent-kit/shared/lib/group-tree'
import { DropLine, useRowDrop, type DragItem } from '@fizz/agent-kit/shared/lib/group-dnd'
import { useDndRef } from '@fizz/agent-kit/shared/lib/dnd-context'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { HostConfig, HostGroup, LocalHostConfig, SshHostConfig } from '@fizz/workspace/host-types'

/** react-dnd 拖拽类型：主机 / 终端与分组各一种，落点按类型分别处理 */
const DND_HOST = 'host-item'
const DND_GROUP = 'host-group'

/** 一个列表块：`groupId` 为空 = 未分组块。数组顺序即 DFS 前序显示顺序 */
interface Block {
  groupId?: string
  items: HostConfig[]
}

/** 本功能区在泛型分组树上的具体实例（树模型纯函数见 `@/shared/lib/group-tree`） */
type HostGroupNode = GroupNode<HostGroup, HostConfig>

/**
 * 分组 Select 的「顶级」哨兵值。
 *
 * Radix Select **不允许**空字符串当 `value`（会当成「无值」而显示占位符），
 * 所以「顶级分组」用一个不可能撞车的哨兵字符串代表。
 */
const TOP_GROUP = '__top__'

/** 拖拽落点处理函数签名（主机与分组共用，由分区统一重排后一次写回） */
type DropHost = (
  dragId: string,
  targetId: string | null,
  targetGroupId: string | undefined,
  after: boolean
) => void
type DropGroup = (dragId: string, targetGroupId: string, after: boolean) => void

/**
 * 行尾小按钮：平时隐形，hover 所在行才浮现；触摸设备没有 hover，常显。
 *
 * 底色来自 `shared/components/RowAction` 的共用底板（与 Agent 侧栏、主区域标签同一套）；
 * 这里只额外补「显形」那部分，**不能**写进底板 —— 见 `AgentSidebar` 里同一处的注释。
 */
const HOST_ACTION = cn(
  ROW_ACTION_CLASS,
  'opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100'
)

/**
 * 分组**子树**的容器：缩进 + 左侧一条竖线。
 *
 * 与 AI Agent 侧栏的工作区子树是同一份（`AgentSidebar` 的 `subList`）：
 * 层级靠 DOM 嵌套累积，竖线跟着一层层往里画 —— 原来只按 `treeIndent(depth)` 加
 * `paddingLeft`，多级分组看起来只是「文字往右挪」，看不出谁挂在谁下面。
 *
 * 用 rem 类名而不是 px：手机端整体放大靠抬根字号（见 `tree-indent.ts` 文件头），
 * 缩进必须跟着文字一起长。
 */
const SUB_TREE = 'ml-3.5 flex flex-col gap-0.5 border-l border-border pl-2.5'

/**
 * 顶部搜索行右侧的图标按钮：与 AI Agent 侧栏「新对话」那颗**逐像素同款**
 * （`size-6` 方块、hover 底色；触摸端放大到 `size-8`，比 28px 的搜索框略高一点，
 * 换来能点准的面积 —— 两者都在 36px 的行里居中，不会看着错位）。
 */
const HEADER_ICON =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8'

/**
 * 分组子树的展开 / 收起动画：`grid-template-rows` 在 `0fr` 与 `1fr` 之间过渡。
 *
 * 不用条件渲染（`{expanded && <div>}`）：那样是「整块出现 / 消失」，没有动画。
 * 也不用 `max-height`：内容高度不定，写死上限会让动画在中段就「停住」。
 * 内容始终挂载、外层 `0fr` + `overflow-hidden` 裁掉，收起时靠 `inert` 摘出 Tab 链。
 */
const TREE_COLLAPSE =
  'grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none'

export function HostsSidebar({
  app,
  width,
  mobileOpen,
  onMobileOpenChange
}: {
  app: AgentApp
  /** 侧栏宽度（px）：由 AppShell 持有并持久化 */
  width: number
  /** 手机端抽屉开关 */
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
}) {
  const t = useT()

  /** 表单弹窗：`editing` 为 null = 新增；弹窗开着时非 null（用一个独立布尔区分「关着」） */
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<HostConfig | null>(null)
  /** 新增时的归属分组（分组行的「在此分组添加」传进来） */
  const [formGroupId, setFormGroupId] = useState<string | undefined>(undefined)
  /** 待确认删除的条目（二次确认弹窗；null = 关着） */
  const [deleteTarget, setDeleteTarget] = useState<HostConfig | null>(null)
  /** 已信任主机密钥管理弹窗（TOFU：撤销旧指纹 / 换密钥后重新确认） */
  const [keysDialogOpen, setKeysDialogOpen] = useState(false)

  /** 显式展开的分组（缺省全收起，与脚本面板一致） */
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  /** 顶部搜索词：按主机 / 终端 / 分组名过滤（口径见 `host-search.ts`） */
  const [searchQuery, setSearchQuery] = useState('')
  /** 新建（id 空）/ 重命名分组；`parentId` 只在新建子分组时带 */
  const [groupEdit, setGroupEdit] = useState<{ id?: string; name: string; parentId?: string } | null>(
    null
  )
  /** 待确认删除的分组 + 「是否连同组内主机一起删」 */
  const [pendingGroupDelete, setPendingGroupDelete] = useState<HostGroup | null>(null)
  const [deleteGroupHosts, setDeleteGroupHosts] = useState(false)
  /** 「移动到…」弹窗 */
  const [moveTarget, setMoveTarget] = useState<HostGroup | null>(null)
  const [moveParent, setMoveParent] = useState<string>(TOP_GROUP)

  const openForm = (target: HostConfig | null, groupId?: string): void => {
    setEditing(target)
    setFormGroupId(groupId)
    setFormOpen(true)
  }

  /** 点一台 SSH 主机 = 在主区域**新开**一个到它的终端标签（可多开，见 tool-tabs） */
  const openHost = (host: SshHostConfig): void => {
    openHostTab(host)
  }

  /**
   * 打开该主机的 **SFTP 文件管理**标签（右键菜单入口，仅 SSH 主机）。
   *
   * 一台主机一条标签：再打开一次是「聚焦已有标签」。本机终端没有远端可浏览，
   * 菜单里按类型挡掉了，这里也收窄成 `SshHostConfig`。
   */
  const openSftp = (host: SshHostConfig): void => {
    openSftpTab(host)
  }

  /**
   * 打开 **SSH 隧道**面板（右键菜单入口，仅 SSH 主机），并**预选**这台主机。
   *
   * 与 SFTP 不同，隧道面板是**全局单例**（隧道列表横跨多台主机），所以这里不是「给这台
   * 主机开一个标签」，而是「打开面板 + 把新建弹窗的主机选成它」；已在面板里时就是聚焦 +
   * 预选，不新开（见 `tool-tabs.ts` 的 `openTunnelTab`）。
   */
  const openTunnels = (host: SshHostConfig): void => {
    openTunnelTab({ hostId: host.id })
  }

  /**
   * 打开 **SSH 隧道**面板（分区标题栏那颗按钮，**不带主机**）。
   *
   * 与右键菜单的 `openTunnels` 是同一个落点（`tunnel:list` 全局单例），差别只在**不预选主机**
   * —— 标题栏的入口是「看看配了哪些隧道 / 新建一条」，不针对某一台机器。
   */
  const openTunnelPanel = (): void => {
    openTunnelTab()
  }

  /**
   * 点一条本机终端配置 = 按它存下的 shell / 工作目录 / 启动参数 / 启动后自动命令开一条终端标签。
   *
   * ⚠️ **与当前项目无关**：「主机与终端」是独立功能，开出来的是**宿主 shell** ——
   * 目录取自**这条配置自己的 `cwd`**（留空 = 主目录），不从 `activeWorkspace` 取，
   * 也不带项目 id（命令历史走全局一份，见 `TerminalPanel` 的 `localHistory`）。以前这里
   * 顺手把当前项目目录 / id 传下去，结果「项目是容器型 → 这条本机终端被 `docker exec`
   * 进容器」，用户报过。
   */
  const openLocalHost = (host: LocalHostConfig): void => {
    openLocalTerminalTab({
      hostId: host.id,
      // 目录来自**这条配置自己**（留空 = 主目录），与当前项目无关
      cwd: host.cwd ?? '',
      shellId: host.shellId ?? null,
      shellName: host.shellName,
      label: host.name,
      args: host.args,
      autoCommand: host.autoCommand
    })
  }

  // ---------- 分组树：模型 / 展开 / 重排 / 增删改 ----------

  const groups = app.hostGroups
  const hosts = app.sshHosts

  const groupTree = useMemo(() => buildGroupTree(groups, hosts), [groups, hosts])
  const ungrouped = useMemo(() => collectUngrouped(hosts, groups), [hosts, groups])
  /** 完整的块结构（拖拽落点计算一律用它，与显示行的展开状态无关） */
  const blocks = useMemo(() => flattenBlocks(groupTree, ungrouped), [groupTree, ungrouped])

  /**
   * 搜索过滤：**显示用**过滤后的树，**拖拽落点仍用完整树**（`blocks`）——
   * 筛选只是视图，重排的坐标必须始终是全量清单，否则「搜索时拖一下，顺序写到看不见的
   * 那些条目中间」会很难解释。搜索期间干脆禁掉拖拽（见 `renderGroupNode`）。
   */
  const searching = searchQuery.trim().length > 0
  const filtered = useMemo(
    () => filterHostTree(groupTree, ungrouped, searchQuery),
    [groupTree, ungrouped, searchQuery]
  )
  const visibleTree = searching ? filtered.tree : groupTree
  const visibleUngrouped = searching ? filtered.ungrouped : ungrouped

  /**
   * 正在拖动的条目是不是「组内主机」：清单末尾那块「移出分组」落区只在拖组内条目时展开。
   * 只取 id 这个原始值 —— 拖拽过程里 collect 会被反复调用，返回对象会白白触发重渲染。
   */
  const draggingHostId = useDragLayer((m) =>
    m.isDragging() && m.getItemType() === DND_HOST
      ? ((m.getItem() as DragItem | undefined)?.id ?? null)
      : null
  )
  const draggingHostInGroup = useMemo(() => {
    if (!draggingHostId) return false
    const host = hosts.find((h) => h.id === draggingHostId)
    return Boolean(host?.groupId && groups.some((g) => g.id === host.groupId))
  }, [draggingHostId, hosts, groups])

  /** 把树摊平成显示行（分组在前，未分组主机平铺在最后） */
  const toggleExpand = (id: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** 展开某分组的整条父链（让新建 / 移动后的分组立刻可见） */
  const expandAncestors = (gid?: string): void => {
    if (!gid) return
    const byId = new Map(groups.map((g) => [g.id, g]))
    const chain: string[] = []
    let cur: HostGroup | undefined = byId.get(gid)
    const seen = new Set<string>()
    while (cur && !seen.has(cur.id)) {
      chain.push(cur.id)
      seen.add(cur.id)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    if (chain.length) setExpanded((prev) => new Set([...prev, ...chain]))
  }

  /** 把调整后的块结构整体写回（分组顺序 + 条目归属一次提交，避免中间态） */
  const commit = (next: Block[]): void => {
    const groupOrder: HostGroup[] = []
    const seen = new Set<string>()
    for (const b of next) {
      if (!b.groupId || seen.has(b.groupId)) continue
      seen.add(b.groupId)
      const g = groups.find((x) => x.id === b.groupId)
      if (g) groupOrder.push(g)
    }
    for (const g of groups) {
      if (!seen.has(g.id)) groupOrder.push(g)
    }
    void app.arrangeHosts({
      groups: groupOrder.map((g) => ({ id: g.id, parentId: g.parentId })),
      hosts: next.flatMap((b) => b.items.map((h) => ({ id: h.id, groupId: b.groupId })))
    })
  }

  /** 主机拖拽落点：插到目标主机前 / 后；`targetId` 为空时追加到目标分组末尾 */
  const dropHost: DropHost = (dragId, targetId, targetGroupId, after) => {
    const next = blocks.map((b) => ({ groupId: b.groupId, items: [...b.items] }))
    const from = next.findIndex((b) => b.items.some((h) => h.id === dragId))
    if (from < 0) return
    const at0 = next[from].items.findIndex((h) => h.id === dragId)
    const [moved] = next[from].items.splice(at0, 1)
    if (targetId) {
      const blk = next.findIndex((b) => b.items.some((h) => h.id === targetId))
      if (blk >= 0) {
        const at = next[blk].items.findIndex((h) => h.id === targetId)
        next[blk].items.splice(at + (after ? 1 : 0), 0, moved)
        commit(next)
        return
      }
    }
    const blk = next.findIndex((b) => b.groupId === targetGroupId)
    if (blk < 0) return
    next[blk].items.push(moved)
    // 拖进收起的分组里等于「东西消失了」：落点分组自动展开 —— 主机清单本来就短，
    // 一条拖没了的条目比请求面板那边更难再被想起来。
    if (targetGroupId) expandAncestors(targetGroupId)
    commit(next)
  }

  /** 分组拖拽落点：移到目标分组前 / 后（整棵子树一起走） */
  const dropGroup: DropGroup = (dragId, targetGroupId, after) => {
    const next = blocks.map((b) => ({ groupId: b.groupId, items: b.items }))
    const from = next.findIndex((b) => b.groupId === dragId)
    if (from < 0) return
    const subtree = subtreeOf(groups, dragId)
    let runLen = 1
    while (
      from + runLen < next.length &&
      next[from + runLen].groupId &&
      subtree.has(next[from + runLen].groupId!)
    ) {
      runLen += 1
    }
    const run = next.splice(from, runLen)
    let to = next.findIndex((b) => b.groupId === targetGroupId)
    if (to < 0) return
    if (after) to += 1
    // 「未分组」块固定首位：分组不能落到它前面
    const firstGroup = next.findIndex((b) => b.groupId)
    if (firstGroup >= 0 && to < firstGroup) to = firstGroup
    next.splice(to, 0, ...run)
    commit(next)
  }

  const submitGroupEdit = async (): Promise<void> => {
    const name = groupEdit?.name.trim()
    if (!groupEdit || !name) return
    const ok = await app.saveHostGroup({
      id: groupEdit.id,
      name,
      parentId: groupEdit.parentId
    })
    if (ok) {
      if (!groupEdit.id) expandAncestors(groupEdit.parentId)
      setGroupEdit(null)
    }
  }

  const confirmGroupDelete = async (): Promise<void> => {
    const target = pendingGroupDelete
    if (!target) return
    const alsoHosts = deleteGroupHosts
    const fallbackName =
      (target.parentId && groups.find((g) => g.id === target.parentId)?.name) ?? t('未分组')
    setPendingGroupDelete(null)
    setDeleteGroupHosts(false)
    const ok = await app.deleteHostGroup(target.id, alsoHosts)
    if (ok) {
      toast.success(
        alsoHosts
          ? t('已删除分组「{name}」：组内及子分组的主机 / 终端已一并删除', { name: target.name })
          : t('已删除分组「{name}」：组内及子分组的主机 / 终端已移到「{fallback}」', {
              name: target.name,
              fallback: fallbackName
            })
      )
    }
  }

  const confirmMoveGroup = async (): Promise<void> => {
    const target = moveTarget
    if (!target) return
    const parentId = moveParent === TOP_GROUP ? undefined : moveParent
    setMoveTarget(null)
    if (parentId === target.parentId) return
    const nextGroups = moveGroup(groups, target.id, parentId)
    const ok = await app.arrangeHosts({
      groups: nextGroups.map((g) => ({ id: g.id, parentId: g.parentId })),
      hosts: hosts.map((h) => ({ id: h.id, groupId: h.groupId }))
    })
    if (ok) {
      if (parentId) expandAncestors(parentId)
      toast.success(
        parentId
          ? t('已移动「{name}」到所选分组下', { name: target.name })
          : t('已移动「{name}」到顶级分组', { name: target.name })
      )
    }
  }

  /** 把一条主机 / 终端移出到「未分组」（只改该条的归属，其余顺序不动） */
  const moveOutOfGroup = (host: HostConfig): void => {
    void app.arrangeHosts({
      groups: groups.map((g) => ({ id: g.id, parentId: g.parentId })),
      hosts: hosts.map((h) => ({
        id: h.id,
        groupId: h.id === host.id ? undefined : h.groupId
      }))
    })
  }

  /** 「移动到…」下拉里的分组选项（缩进反映层级；排掉自身与自己的子树，避免成环） */
  const flatGroupOptions = useMemo((): Array<{ id: string; name: string; depth: number }> => {
    const skip = moveTarget ? subtreeOf(groups, moveTarget.id) : new Set<string>()
    const out: Array<{ id: string; name: string; depth: number }> = []
    const walk = (nodes: HostGroupNode[], depth: number): void => {
      for (const n of nodes) {
        if (skip.has(n.group.id)) continue
        out.push({ id: n.group.id, name: n.group.name, depth })
        walk(n.children, depth + 1)
      }
    }
    walk(buildGroupTree(groups, []), 0)
    return out
  }, [groups, moveTarget])

  /**
   * 两份分组下拉的可见标题（`items` 与列表共用同一份，避免两处字面量漂移）。
   * Base UI 不给 `items` 时触发器里显示的是原始 value（分组 id）。
   */
  const groupSelectItems: Record<string, string> = {
    [TOP_GROUP]: t('顶级分组'),
    ...Object.fromEntries(flatGroupOptions.map((o) => [o.id, o.name]))
  }

  /**
   * 分组树：**递归渲染**（不再拍平成 `rows` 再按 `depth` 加 `paddingLeft`）。
   *
   * 拍平那版画不出「展开后左侧一条竖线」，而那条线是「谁挂在谁下面」唯一的视觉线索 ——
   * 多级分组只靠缩进，看着就是「文字往右挪」。递归之后层级由 DOM 嵌套累积：
   * 每进一层套一个 `SUB_TREE`（与 AI Agent 侧栏的工作区子树同一份）。
   *
   * 先定义 `renderHost` 再定义 `renderGroupNode`：后者在闭包里调前者，
   * 反过来写会踩 TDZ。
   */
  const renderHost = (host: HostConfig, hasGroup: boolean): ReactNode => (
    <div key={host.id}>
      <HostRow
        host={host}
        hasGroup={hasGroup}
        // 搜索期间禁拖：落点按完整清单算，与眼前这份筛过的列表对不上
        dragDisabled={searching}
        onOpen={() => (host.kind === 'local' ? openLocalHost(host) : openHost(host))}
        onSftp={openSftp}
        onTunnels={openTunnels}
        onEdit={() => openForm(host)}
        onDuplicate={() => void app.duplicateSshHost(host.id)}
        onMoveOut={() => moveOutOfGroup(host)}
        onDelete={() => setDeleteTarget(host)}
        onDropHost={dropHost}
        onDropGroup={dropGroup}
      />
    </div>
  )

  const renderGroupNode = (node: HostGroupNode): ReactNode => {
    const group = node.group
    const isEmpty = node.items.length === 0 && node.children.length === 0
    // 搜索时**强制展开**：命中藏在收起的分组里等于没搜到
    const isExpanded = searching || expanded.has(group.id)
    return (
      <div key={group.id} className="flex flex-col gap-0.5">
        <GroupRow
          node={node}
          expanded={isExpanded}
          collapsible={!searching}
          // 搜索时点箭头也不该收起（收起就看不见命中了），折叠入口整个失效
          onToggle={() => {
            if (!searching) toggleExpand(group.id)
          }}
          dragDisabled={searching}
          onAddHost={() => openForm(null, group.id)}
          onNewSub={() => {
            setGroupEdit({ name: '', parentId: group.id })
            expandAncestors(group.id)
          }}
          onMove={() => {
            setMoveParent(group.parentId ?? TOP_GROUP)
            setMoveTarget(group)
          }}
          onRename={() => setGroupEdit({ id: group.id, name: group.name })}
          onDelete={() => {
            setDeleteGroupHosts(false)
            setPendingGroupDelete(group)
          }}
          onDropHost={dropHost}
          onDropGroup={dropGroup}
        />
        {/*
          子树**始终挂载**（`0fr` 时被裁掉）：这是展开 / 收起有动画的前提，
          收起后内容仍在 DOM 里，靠 `inert` 挡住 Tab 与读屏。
        */}
        {!isEmpty && (
          <div
            className={TREE_COLLAPSE}
            style={{ gridTemplateRows: isExpanded ? '1fr' : '0fr' }}
            inert={!isExpanded}
          >
            <div className={cn(SUB_TREE, 'min-h-0 overflow-hidden')}>
              {node.children.map(renderGroupNode)}
              {node.items.map((h) => renderHost(h, true))}
            </div>
          </div>
        )}
      </div>
    )
  }

  const pendingSubtreeHostCount = pendingGroupDelete
    ? countSubtreeItems(groups, hosts, pendingGroupDelete.id)
    : 0

  return (
    /*
      骨架（外壳 + 分区容器）交给 `shared/components/SidebarScaffold`，三个功能区侧栏共用
      同一份 —— 这里只声明内容。

      版式与 AI Agent 侧栏**同构**（`shared/components/SidebarGroups`）：
      一个 `SectionShell` 里只有一块内容组，顶部那行是**搜索 + 隧道 / 脚本 / 新建**
      （组自己的 `header`，不折叠），清单在下面自己滚，外层只在窗口极矮时兜底滚一次。

      ⚠️ 弹窗挂在骨架**外面**（同一个 fragment 里并列，见文件末尾）：它们既不属于任何一个
      分区，也不该让这层骨架重新长出各功能区特有的东西 —— 见 `SidebarScaffold` 里那条说明。
    */
    <>
      <SidebarScaffold
        width={width}
        mobileOpen={mobileOpen}
        onMobileOpenChange={onMobileOpenChange}
      >
        {/*
          主机 / 终端：**一个**分区装一块内容组。
          脚本已经不在这里了（它是主区域的 `scripts:list` 标签页，入口在搜索行右侧），
          所以这块组自己吃满剩下的高度 —— `size="fill"` + `grow={1}`，不再需要与别的组
          按权重分。
        */}
        <SectionShell minHeight={200}>
          <SectionContent>
            {/*
              **外层兜底滚动容器**（与 AI Agent 侧栏同构）：组自己滚，这层只在窗口极矮、
              组的 `minHeight` 放不下时才兜底滚一次。
              `px-2` 与 AI Agent 侧栏的列表容器同宽：行自己还有 `px-2`，所以清单里文字的
              左边距 = 8 + 8 = 16px，与项目树里的行**同列**。两条侧栏别单独改其中一个 ——
              来回切时文字会左右挪一下。
            */}
            <div className="flex min-h-0 flex-1 flex-col overflow-auto no-scrollbar px-2">
              <SidebarGroup
                // 传 `header` 就恒展开（见 `SidebarGroup` 的说明）：顶部搜索行不折叠，
                // 折叠对「每天都在用的主机清单」没有意义，藏起来只会让人以为主机没了。
                header={
                  /*
                    与 AI Agent 侧栏的会话头部**逐像素同构**：搜索框吃剩余宽度，
                    右侧一排 `size-6` 图标钮。横向不加内边距 —— 行的底色从容器内缘
                    （8px）铺到内缘，搜索框的底色也必须从 8px 起，否则 hover 时露出两套边。
                  */
                  <div className="mb-1 flex h-9 shrink-0 items-center gap-1.5">
                    <div className="min-w-0 flex-1">
                      <SearchField size="xs" className="px-0 py-0">
                        <input
                          type="search"
                          name="fizz-host-search"
                          value={searchQuery}
                          onChange={(event) => setSearchQuery(event.target.value)}
                          placeholder={t('搜索主机')}
                          aria-label={t('搜索主机')}
                          autoComplete="off"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          data-lpignore="true"
                          data-1p-ignore="true"
                          data-form-type="other"
                          className="[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
                        />
                      </SearchField>
                    </div>
                    {/*
                      新建：下拉选「主机」还是「分组」。合成一颗是刻意的 —— 两件事同属
                      「往清单里加东西」。
                    */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={t('新建')}
                          title={t('新建')}
                          className={HEADER_ICON}
                        >
                          <Plus className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem onSelect={() => openForm(null)}>
                          <Server className="size-3.5" />
                          {t('新建主机')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setGroupEdit({ name: '' })}>
                          <FolderPlus className="size-3.5" />
                          {t('新建分组')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    {/*
                      更多：隧道 / 脚本 / 已信任主机密钥都是低频入口，收进一颗「更多」里，
                      把宽度让给搜索框（三颗常驻图标会把搜索框挤得很窄）。
                      隧道 / 脚本是全局单例面板，与主机清单无关；针对单机的入口仍在主机行
                      右键菜单里。已信任主机密钥用来撤销旧指纹（服务器换密钥后旧指纹会一直
                      拒绝连接）。
                    */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={t('更多')}
                          title={t('更多')}
                          className={HEADER_ICON}
                        >
                          <MoreHorizontal className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem onSelect={openTunnelPanel}>
                          <Network className="size-3.5" />
                          {t('隧道')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => openScriptsTab()}>
                          <FileCode2 className="size-3.5" />
                          {t('脚本')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setKeysDialogOpen(true)}>
                          <KeyRound className="size-3.5" />
                          {t('已信任主机密钥')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                }
                size="fill"
                grow={1}
                className="pb-2"
              >
                {/* 清单没落地 = 加载窗口：上骨架，别先闪空态。加载失败（app.error）
                    回退真实空态，错误信息另有横幅展示 */}
                {!app.hostsLoaded && !app.error ? (
                  <SidebarRowsSkeleton rows={2} />
                ) : searching && filtered.total === 0 ? (
                  <div className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">
                    {t('没有匹配的主机')}
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {/* 分组树（递归：每层子树自带左侧竖线）+ 未分组条目平铺在最下面 */}
                    {visibleTree.map(renderGroupNode)}
                    {visibleUngrouped.map((h) => renderHost(h, false))}
                    {/*
                      清单末尾的「移出分组」落区：主机能落的位置（另一条主机 / 分组行）
                      全都带分组归属，未分组清单为空时就没有任何地方能把它拖出来。
                      只在拖组内条目时展开，平时是零高占位（节点常驻，拖起来就能接住）。
                    */}
                    <UngroupedDropZone
                      active={!searching && draggingHostInGroup}
                      onDropHost={dropHost}
                    />
                  </div>
                )}
              </SidebarGroup>
            </div>
          </SectionContent>
        </SectionShell>
      </SidebarScaffold>

      {/* 底部不再放「菜单」按钮：它已经搬到**底部状态栏**左侧（AppShell → StatusBar），
          两个功能区共用那一份 —— 侧栏各自再挂一份，收起侧栏时又得多渲染一处 */}

      {/* 添加 / 编辑表单（`editing` 为 null = 新增；顶部可切本地终端 / SSH）。
          `defaultGroupId` 只作用于新增 —— 从分组行的「在此分组添加」进来时预置归属。 */}
      <HostDialog
        app={app}
        open={formOpen}
        editing={editing}
        defaultGroupId={formGroupId}
        onOpenChange={setFormOpen}
      />

      {/* 已信任主机密钥（TOFU）：撤销旧指纹，下次连接重新确认 */}
      <TrustedHostKeysDialog open={keysDialogOpen} onOpenChange={setKeysDialogOpen} />

      {/* 删除条目：二次确认（SSH 说清连带影响 —— 用了它当跳板的主机会被摘掉跳板） */}
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        title={deleteTarget?.kind === 'local' ? t('删除本机终端？') : t('删除 SSH 主机？')}
        description={
          deleteTarget
            ? deleteTarget.kind === 'local'
              ? t('「{name}」会从列表里移除。已经打开的终端标签不受影响。', {
                  name: deleteTarget.name
                })
              : t('「{name}」（{summary}）会从列表里移除。以它为跳板机的主机会变成直连，删掉就得重新添加。已经打开的终端标签不受影响，但关掉之后就再也连不上了。', {
                  name: deleteTarget.name,
                  summary: hostSummary(deleteTarget)
                })
            : ''
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget
          setDeleteTarget(null)
          if (target) void app.deleteSshHost(target.id)
        }}
      />

      {/* 新建 / 重命名分组：只有新建时才有「上级分组」这一项（重命名不改层级，层级靠拖拽 / 移动到…） */}
      <Dialog open={groupEdit !== null} onOpenChange={(open) => !open && setGroupEdit(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{groupEdit?.id ? t('重命名分组') : t('新建分组')}</DialogTitle>
            <DialogDescription>
              {t('SSH 主机与本机终端共用分组。')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Input
              variant="muted"
              autoFocus
              value={groupEdit?.name ?? ''}
              placeholder={t('分组名称')}
              onChange={(e) =>
                setGroupEdit((s) => (s ? { ...s, name: e.target.value } : s))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitGroupEdit()
              }}
            />
            {!groupEdit?.id && (
              <Select
                value={groupEdit?.parentId ?? TOP_GROUP}
                items={groupSelectItems}
                onValueChange={(v) =>
                  setGroupEdit((s) => (s ? { ...s, parentId: v === TOP_GROUP ? undefined : v } : s))
                }
              >
                <SelectTrigger variant="muted" className="w-full">
                  <SelectValue placeholder={t('顶级分组')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TOP_GROUP}>{t('顶级分组')}</SelectItem>
                  {flatGroupOptions.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      <span style={{ paddingLeft: treeIndent(o.depth, 12, 0) }}>{o.name}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <DialogFooter>
            <Button data-dialog-dismiss="" variant="ghost" onClick={() => setGroupEdit(null)}>
              {t('取消')}
            </Button>
            <Button disabled={!groupEdit?.name.trim()} onClick={() => void submitGroupEdit()}>
              {t('保存')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除分组：二次确认 +「是否连组内主机一起删」（不勾 = 组内条目上移一级，不丢数据） */}
      <Dialog
        open={pendingGroupDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingGroupDelete(null)
            setDeleteGroupHosts(false)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('删除分组「{name}」？', { name: pendingGroupDelete?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>
              {t('它的子分组会一并删除。')}
              {pendingSubtreeHostCount > 0
                ? t('组内及子分组共有 {count} 个主机 / 终端。', { count: pendingSubtreeHostCount })
                : t('组内没有主机 / 终端。')}
            </DialogDescription>
          </DialogHeader>
          {pendingSubtreeHostCount > 0 && (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={deleteGroupHosts}
                onCheckedChange={(v) => setDeleteGroupHosts(v === true)}
              />
              {t('同时删除组内（含子分组）的主机 / 终端')}
            </label>
          )}
          <DialogFooter>
            <Button data-dialog-dismiss="" autoFocus
              variant="ghost"
              onClick={() => {
                setPendingGroupDelete(null)
                setDeleteGroupHosts(false)
              }}
            >
              {t('取消')}
            </Button>
            <Button variant="destructive" onClick={() => void confirmGroupDelete()}>
              {deleteGroupHosts ? t('删除分组与组内条目') : t('仅删除分组')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 移动到…：多级树下光靠拖拽不好「一步到顶级 / 到很深的组」，留一个显式入口 */}
      <Dialog open={moveTarget !== null} onOpenChange={(open) => !open && setMoveTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('移动分组「{name}」', { name: moveTarget?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>
              {t('整棵子树一起移动。')}
            </DialogDescription>
          </DialogHeader>
          <Select value={moveParent} items={groupSelectItems} onValueChange={setMoveParent}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder={t('顶级分组')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TOP_GROUP}>{t('顶级分组')}</SelectItem>
              {flatGroupOptions.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  <span style={{ paddingLeft: treeIndent(o.depth, 12, 0) }}>{o.name}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button data-dialog-dismiss="" variant="ghost" onClick={() => setMoveTarget(null)}>
              {t('取消')}
            </Button>
            <Button onClick={() => void confirmMoveGroup()}>{t('移动')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * 分组行：文件夹图标 + 名称 + **名字右侧**的展开箭头（hover 浮现）+ 行尾 hover 浮现的
 * 「在此分组添加」。
 *
 * 箭头的位置与显隐照 AI Agent 侧栏的**工作区行**：跟着名字走、平时隐身 —— 整行可点也能
 * 展开，箭头只是「这里能展开」的提示，一排常显的箭头会跟行首图标抢注意力。展开后的子树
 * 由 `renderGroupNode` 套 `SUB_TREE`（左侧一条竖线），那才是层级的主要视觉线索。
 *
 * 空分组（既无子分组也无条目）**不参与折叠** —— 箭头不转、点了也不展开，与脚本面板一致：
 * 一个点了没反应的箭头比没有箭头更让人困惑。
 *
 * 拖拽：分组可拖（整棵子树一起走）；落点判定「落在行的上半 / 下半」决定插到它前面还是后面。
 */
function GroupRow({
  node,
  expanded,
  collapsible = true,
  dragDisabled,
  onToggle,
  onAddHost,
  onNewSub,
  onMove,
  onRename,
  onDelete,
  onDropHost,
  onDropGroup
}: {
  node: HostGroupNode
  expanded: boolean
  /** 搜索中：树被强制展开，箭头藏起来（点了也没反应，不如不画） */
  collapsible?: boolean
  /** 搜索中：落点按完整清单算，与眼前筛过的列表对不上，干脆不许拖 */
  dragDisabled?: boolean
  onToggle: () => void
  onAddHost: () => void
  onNewSub: () => void
  onMove: () => void
  onRename: () => void
  onDelete: () => void
  onDropHost: DropHost
  onDropGroup: DropGroup
}): ReactElement {
  const t = useT()
  const group = node.group
  const isEmpty = node.items.length === 0 && node.children.length === 0

  const [{ isDragging }, dragRef] = useDrag<DragItem, void, { isDragging: boolean }>(
    () => ({
      type: DND_GROUP,
      item: { id: group.id },
      canDrag: () => !dragDisabled,
      collect: (m) => ({ isDragging: m.isDragging() })
    }),
    [group.id, dragDisabled]
  )

  const { ref, over, after } = useRowDrop<HTMLDivElement>(
    DND_HOST,
    DND_GROUP,
    (item) => item.id !== group.id,
    (item, type, at) => {
      if (type === DND_GROUP) onDropGroup(item.id, group.id, at)
      else onDropHost(item.id, null, group.id, at)
    },
    dragRef
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={ref}
          onClick={collapsible ? onToggle : undefined}
          className={cn(
            'group/grp relative flex items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm text-foreground transition-colors hover:bg-primary-soft',
            collapsible ? 'cursor-pointer' : 'cursor-default',
            isDragging && 'opacity-40',
            over && 'bg-primary/10'
          )}
        >
          {over && <DropLine after={after} />}
          {/* 行首图标：与下面的主机行（`size-4`）同宽，同层文字才对得齐 ——
              分组行的箭头搬到名字右边之后，左边空着会让人以为这行是缩进错位 */}
          {expanded && !isEmpty ? (
            <FolderOpen className="size-4 shrink-0" />
          ) : (
            <Folder className="size-4 shrink-0" />
          )}
          <span className="min-w-0 truncate">{group.name}</span>
          {/*
            展开 / 收起箭头：跟着名字走、**平时隐身**，hover 整行（或键盘聚焦到这颗按钮）
            才浮现 —— 与 AI Agent 侧栏的工作区行同一套规矩：侧栏本来就窄，一排常显的箭头
            会跟行首图标抢注意力；整行可点也能展开，箭头只是「这里能展开」的提示。
            触摸端没有 hover，用 `max-md:opacity-100` 常显（那时它是唯一的手势入口）。
          */}
          <button
            type="button"
            aria-label={expanded ? t('收起分组') : t('展开分组')}
            // 搜索中树被强制展开：箭头藏起来（点了也没反应，不如不画）
            aria-hidden={!collapsible}
            tabIndex={collapsible ? undefined : -1}
            onClick={(e) => {
              e.stopPropagation()
              onToggle()
            }}
            className={cn(
              'shrink-0 rounded transition-opacity hover:bg-foreground/10',
              collapsible
                ? 'opacity-0 group-hover/grp:opacity-100 focus-visible:opacity-100 max-md:opacity-100'
                : 'pointer-events-none opacity-0'
            )}
          >
            {/* 空分组：箭头压暗表示「点了也不会展开」。⚠️ 压暗要落在**图标**上，
                不能和按钮的 `opacity-0` 并列 —— 两个 opacity 工具类同特异度，
                谁生效取决于产物 CSS 的顺序 */}
            <ChevronRight
              className={cn(
                'size-3.5 transition-transform duration-200',
                expanded && !isEmpty && 'rotate-90',
                isEmpty && 'opacity-30'
              )}
            />
          </button>
          {/* 撑开剩余宽度：名字按自身宽度占位，箭头才跟着名字往右走（与工作区行同款） */}
          <span className="min-w-0 flex-1" />
          {/* hover 浮现的「在此分组添加」：与右键菜单同一组动作的快捷方式（右键是主入口）。
              ⚠️ 用 `group/grp` 这个**具名** group，不能吃行的 `group` —— 行上的 `group`
              还管着主机行的浮层显形，两者混在一起会让「悬停一行时另一类行的按钮也冒出来」。 */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('在「{name}」中添加', { name: group.name })}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  ROW_ACTION_CLASS,
                  'shrink-0 opacity-0 group-hover/grp:opacity-100 max-md:opacity-100'
                )}
              >
                <Plus className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <DropdownMenuItem onSelect={onAddHost}>
                <Plus className="size-3.5" />
                {t('添加主机')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onNewSub}>
                <FolderPlus className="size-3.5" />
                {t('新建子分组')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem onSelect={onAddHost}>
          <Plus className="size-3.5" />
          {t('添加主机')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onNewSub}>
          <FolderPlus className="size-3.5" />
          {t('新建子分组')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onMove}>
          <FolderInput className="size-3.5" />
          {t('移动到…')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onRename}>
          <Pencil className="size-3.5" />
          {t('重命名')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 className="size-3.5" />
          {t('删除分组')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * 主机 / 终端行：图标 + 名称，右键菜单与行尾浮层动作。
 *
 * 行里不再显示连接信息（见文件头），悬停提示就是核对地址的地方。
 *
 * 拖拽：本行可拖；落点判定「落在行的上半 / 下半」决定插到它前面还是后面。
 * 落到一条**有分组**的主机上 = 跟着它进同一个分组；落到未分组的主机上 = 移出分组。
 */
function HostRow({
  host,
  hasGroup,
  dragDisabled,
  onOpen,
  onSftp,
  onTunnels,
  onEdit,
  onDuplicate,
  onMoveOut,
  onDelete,
  onDropHost,
  onDropGroup
}: {
  host: HostConfig
  hasGroup: boolean
  /** 搜索中：见 `GroupRow` 的同名属性 */
  dragDisabled?: boolean
  onOpen: () => void
  onSftp: (host: SshHostConfig) => void
  onTunnels: (host: SshHostConfig) => void
  onEdit: () => void
  /** 复制成新条目（服务端克隆，凭据一起带走；名字自动加「副本」后缀） */
  onDuplicate: () => void
  onMoveOut: () => void
  onDelete: () => void
  onDropHost: DropHost
  onDropGroup: DropGroup
}): ReactElement {
  const t = useT()
  const isLocal = host.kind === 'local'
  // 行里不再显示连接信息（见文件头），悬停提示就是核对地址的地方。
  // 本机终端顺带把**工作目录**也带上：同一个 shell 配两条不同目录的终端很常见，
  // 光看 shell 名分不出来。
  const detail = isLocal
    ? [host.shellName ?? t('默认终端'), host.cwd].filter(Boolean).join(' · ')
    : hostSummary(host)
  const title = isLocal
    ? t('打开 {name} · {detail}', { name: host.name, detail })
    : t('打开 {name} · {detail} · 再点会新开一个标签', { name: host.name, detail })

  const [{ isDragging }, dragRef] = useDrag<DragItem, void, { isDragging: boolean }>(
    () => ({
      type: DND_HOST,
      item: { id: host.id },
      canDrag: () => !dragDisabled,
      collect: (m) => ({ isDragging: m.isDragging() })
    }),
    [host.id, dragDisabled]
  )

  const { ref, over, after } = useRowDrop<HTMLDivElement>(
    DND_HOST,
    DND_GROUP,
    (item, type) =>
      type === DND_GROUP ? hasGroup && item.id !== host.groupId : item.id !== host.id,
    (item, type, at) => {
      if (type === DND_GROUP) {
        if (hasGroup && host.groupId) onDropGroup(item.id, host.groupId, at)
      } else {
        onDropHost(item.id, host.id, host.groupId, at)
      }
    },
    dragRef
  )

  return (
    /*
      右键菜单（仅 SSH 主机有「SFTP 文件管理」这一项）：本机终端没有
      远端可浏览，所以对它只留「连接 / 编辑 / 删除」三项，菜单结构与
      SSH 主机略有差别 —— 与其给本机终端也摆一个点了就报错的入口，
      不如按类型少列一项。
    */
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={ref}
          onClick={onOpen}
          onMouseEnter={(e) => revealTruncatedName(e.currentTarget)}
          onMouseLeave={(e) => resetTruncatedName(e.currentTarget)}
          title={title}
          className={cn(
            'group relative flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm text-foreground transition-colors hover:bg-primary-soft',
            isDragging && 'opacity-40',
            over && 'bg-primary/10'
          )}
        >
          {over && <DropLine after={after} />}
          {isLocal ? (
            <SquareTerminal className="size-4 shrink-0" />
          ) : (
            <Cloud className="size-4 shrink-0" />
          )}
          {/* `data-name-text`：被行尾浮层挤成省略号时由 lib/hover-reveal.ts 滑到行尾。
              **不给**自己的颜色：整行是 `text-muted-foreground`、hover 才加深到
              `text-foreground` —— 与 AI Agent 侧栏的项目行 / 会话行同一套
              （行名比行本身更亮会让侧栏里的灰阶层级乱掉）。 */}
          <div
            data-name-text
            className="min-w-0 flex-1 truncate transition-[padding] group-hover:pe-24 max-md:pe-24"
          >
            {host.name}
          </div>

          {/*
            复制 / 编辑 / 删除：绝对定位在行尾、hover 整行才浮现（见文件头）。

            ⚠️ `rounded-r-md` 不能省：这层是不透明的渐隐底色，方角压在行上会把行的
            `rounded-md` 右圆角盖掉（表现就是「hover 一行时高亮的右边是直角」）。
            半径与行一致，两段圆弧正好重合。
          */}
          <div
            className={cn(
              'pointer-events-none absolute right-0 top-0 flex h-full items-center gap-0.5 rounded-r-md pl-4 pr-1.5',
              'bg-gradient-to-l from-sidebar from-70% to-transparent',
              'opacity-0 transition-opacity',
              'group-hover:pointer-events-auto group-hover:opacity-100 max-md:pointer-events-auto max-md:opacity-100'
            )}
          >
            <IconTip label={t('复制 {name}', { name: host.name })}>
              <button
                type="button"
                aria-label={t('复制 {name}', { name: host.name })}
                onClick={(e) => {
                  e.stopPropagation()
                  onDuplicate()
                }}
                className={HOST_ACTION}
              >
                <Copy className="size-3.5" />
              </button>
            </IconTip>
            <IconTip label={t('编辑 {name}', { name: host.name })}>
              <button
                type="button"
                aria-label={t('编辑 {name}', { name: host.name })}
                onClick={(e) => {
                  e.stopPropagation()
                  onEdit()
                }}
                className={HOST_ACTION}
              >
                <Pencil className="size-3.5" />
              </button>
            </IconTip>
            <IconTip label={t('删除 {name}', { name: host.name })}>
              <button
                type="button"
                aria-label={t('删除 {name}', { name: host.name })}
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete()
                }}
                className={cn(HOST_ACTION, 'hover:text-destructive')}
              >
                <Trash2 className="size-3.5" />
              </button>
            </IconTip>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <ContextMenuItem onSelect={onOpen}>
          {isLocal ? (
            <>
              <SquareTerminal className="size-3.5" />
              {t('打开终端')}
            </>
          ) : (
            <>
              <Server className="size-3.5" />
              {t('连接')}
            </>
          )}
        </ContextMenuItem>
        {/* SFTP 文件管理：只有远端 SSH 主机有文件系统可浏览 */}
        {!isLocal && (
          <ContextMenuItem onSelect={() => onSftp(host)}>
            <FolderOpen className="size-3.5" />
            {t('SFTP 文件管理')}
          </ContextMenuItem>
        )}
        {/* 隧道：同样只有 SSH 主机能承载（本机终端没有可复用的 SSH 连接）。
            打开的是全局隧道面板，并把这台主机预选进「新建隧道」弹窗。 */}
        {!isLocal && (
          <ContextMenuItem onSelect={() => onTunnels(host)}>
            <Network className="size-3.5" />
            {t('隧道…')}
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={onEdit}>
          <Pencil className="size-3.5" />
          {t('编辑')}
        </ContextMenuItem>
        {/* 复制成新条目：服务端按原条目克隆（凭据一起带走），名字自动加「副本」后缀 */}
        <ContextMenuItem onSelect={onDuplicate}>
          <Copy className="size-3.5" />
          {t('复制')}
        </ContextMenuItem>
        {/* 移出分组：只在真的在某个分组里时才给（未分组的条目点了等于什么都没发生） */}
        {hasGroup && (
          <ContextMenuItem onSelect={onMoveOut}>
            <FolderInput className="size-3.5" />
            {t('移出分组')}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 className="size-3.5" />
          {t('删除')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * 清单末尾的「移出分组」落区：把组内主机拖到这儿 = 移到「未分组」末尾。
 *
 * 为什么需要它：主机能落的两个位置（另一条主机行 / 分组行）都带分组归属 ——
 * 落到未分组主机上算移出，落到分组行上算放进去；**未分组清单为空时**
 * （主机都整理进分组了）就没有任何落点能把条目拖出来。这块落区补上「未分组」这个落点。
 *
 * 只在拖动组内条目时展开（`active`）；平时零高占位，但节点常驻 ——
 * 落点必须从挂载起就注册着，拖起来才接得住。
 */
function UngroupedDropZone({
  active,
  onDropHost
}: {
  /** 正在拖的是一条组内主机：展开落区、接受放置 */
  active: boolean
  onDropHost: DropHost
}): ReactElement {
  const t = useT()
  // 回调放进 ref 取最新：`useDrop` 用工厂 + 空依赖（见 `useRowDrop` 的说明）
  const cfg = useRef({ active, onDropHost })
  cfg.current = { active, onDropHost }

  const [{ isOver }, connect] = useDrop<DragItem, void, { isOver: boolean }>(
    () => ({
      accept: DND_HOST,
      canDrop: () => cfg.current.active,
      // targetId 为空 + targetGroupId 为 undefined = 追加到「未分组」块末尾
      drop: (item) => cfg.current.onDropHost(item.id, null, undefined, false),
      collect: (m) => ({ isOver: m.isOver() && m.canDrop() })
    }),
    []
  )
  const ref = useDndRef<HTMLDivElement>(connect)

  return (
    <div
      ref={ref}
      aria-hidden={!active}
      className={cn(
        'flex items-center justify-center overflow-hidden rounded-md text-xs transition-all',
        active
          ? 'min-h-9 border border-dashed px-2 py-1.5'
          : 'h-0 border-0 opacity-0',
        active &&
          (isOver
            ? 'border-primary bg-primary/10 text-foreground'
            : 'border-border text-muted-foreground')
      )}
    >
      {active ? t('拖到此处移出分组') : null}
    </div>
  )
}
