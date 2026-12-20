"use client";

/**
 * 侧边栏外壳：渲染**当前功能区**的侧边栏面板（访问过的功能区保持挂载，见下）。
 *
 * 职责刻意收窄 —— 只做「解析当前功能区 → 把面板要的 props 灌进去」。宽度、折叠
 * 动画、右缘拖拽条都留在 `AppShell`（它们与主区域的排布耦合在一起，放这里会变成
 * 两个组件争同一份布局状态）。
 *
 * 面板要的数据（app…）从 `useAppContext()` 就地取；
 * 外壳本地的动作（新建弹窗…）由 `AppShell` 透传 —— 那些弹窗挂在 `AppShell` 顶层，
 * 状态也在那里。
 *
 * ⚠️ 设置 / 命令面板**不在**这份契约里：它们的入口是活动栏底部那个「菜单」
 * （`SidebarMenu`，由 `AppShell` 渲染），侧栏面板不必知道它们的存在。以前这里要
 * 透传 `onOpenSettings` / `onOpenCommandPalette` 是因为每个功能区侧栏
 * 底部各挂了一份菜单 —— 那三份已经合并成活动栏那一份了。
 * 主题（明暗 / 强调色 / 配色 / 背景）更不在：它是 设置 → 外观，菜单里那项已删除。
 *
 * ## 访问过的面板**保持挂载**（切换功能区不再重建）
 *
 * 早先这里只渲染当前功能区那一个面板：`activity.sidebar` 换个组件类型 = React 卸载
 * 旧面板、重建新面板，切一次活动栏就把面板里的**全部组件内状态**清空 ——
 * AI Agent 侧栏的项目筛选、会话搜索词，以及 `gitInfos`（会话行第三行的分支名）。
 * 症状是「切回 AI Agent 的时候分支名先空一拍、再等每个项目重跑 `git status` 才填上」。
 *
 * 现在按 id 记住**访问过**的功能区，切走只把面板 CSS 隐藏，组件与状态都留在原地；
 * 没点过的功能区仍然不挂载（不为「万一」在后台拉数据 / 挂监听）。
 *
 * ⚠️ 隐藏用 `invisible`（保留布局）而不是 `display:none`：会话行是靠 framer-motion 的
 * `height: auto` 展开的，`display:none` 下量不到尺寸 —— 隐藏期间新增的行会量成 0 高度，
 * 切回来就是一排压扁的行。`visibility: hidden` 照常可测，只是不画、也进不了 Tab / 读屏。
 */
import { useEffect, useState } from 'react'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useActiveActivity } from '../activities'

export interface SidebarProps {
  /** 落到**空态**对话页（初始页）—— 添加项目成功后的落点 */
  onOpenChatView: () => void
  /** 项目设置创建 / 导入工作区后的落点。 */
  onWorkspaceCreated: (workspaceId: string) => void
  /** 侧边栏宽度（px）：由 AppShell 持有并持久化（右缘拖拽条也在 AppShell） */
  width: number
}

export function Sidebar({
  onOpenChatView,
  onWorkspaceCreated,
  width
}: SidebarProps) {
  const { activity, activities } = useActiveActivity()
  const {
    app,
    openConversation,
    deleteConversation,
    mobileSidebarOpen,
    setMobileSidebarOpen
  } = useAppContext()

  /**
   * 「访问过」的功能区 id（见文件头）：切走之后面板继续挂载，只换可见性。
   *
   * 首帧就把当前功能区的 id 记进来，之后每次切换在 effect 里补记。渲染用的是
   * `mountedIds`（已访问 ∪ 当前）—— 这样切过去的那一拍面板就已经挂上，不用等
   * effect 补完再渲染一次，否则新面板会晚一帧出现。
   */
  const [visitedIds, setVisitedIds] = useState<string[]>(() => [activity.id])
  useEffect(() => {
    // 已经在里面时返回 `prev`，React 看到同一个引用直接跳过重渲
    setVisitedIds((prev) => (prev.includes(activity.id) ? prev : [...prev, activity.id]))
  }, [activity.id])
  const mountedIds = visitedIds.includes(activity.id)
    ? visitedIds
    : [...visitedIds, activity.id]

  const mounted = activities.filter((item) => item.sidebar && mountedIds.includes(item.id))
  // 一个面板都没有：外壳按 `sidebarVisible=false` 收成 0 宽（当前功能区没有侧栏，且还没访问过别的）
  if (mounted.length === 0) return null

  return (
    /**
     * 面板**叠在同一格里**（`absolute inset-0`），不是上下排：多份 `h-full` 会互相挤出去。
     * 隐藏项只是 `invisible`，布局尺寸照旧（原因见文件头）。
     */
    <div className="relative h-full">
      {mounted.map((item) => {
        const Panel = item.sidebar
        if (!Panel) return null
        const active = item.id === activity.id
        return (
          <div
            key={item.id}
            aria-hidden={active ? undefined : true}
            /*
              非当前面板除了 `invisible` 还要 `opacity-0`：手机抽屉形态的
              `ActivitySidebar` 是 `fixed z-40` 且自己带 `visibility` 过渡，父层
              只改 `visibility` 时继承值会被它按 200ms 过渡（过渡期间规范仍按
              visible 绘制），旧插件侧栏就会在新 activity 的侧栏上层闪一下再消失。
              `opacity` 立即作用到整棵子树，且同样不影响布局尺寸（framer-motion
              仍能量高度）。
            */
            className={cn(
              "absolute inset-0",
              !active && "invisible opacity-0 pointer-events-none"
            )}
          >
            <Panel
              app={app}
              onOpenChatView={onOpenChatView}
              onOpenConversation={openConversation}
              onDeleteConversation={deleteConversation}
              onWorkspaceCreated={onWorkspaceCreated}
              width={width}
              mobileOpen={mobileSidebarOpen}
              onMobileOpenChange={setMobileSidebarOpen}
            />
          </div>
        )
      })}
    </div>
  )
}
