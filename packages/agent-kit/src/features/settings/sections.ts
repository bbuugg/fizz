/**
 * 设置的**分组清单**：三端共用的一份（桌面两栏 / 手机两级 / web 弹窗的菜单都由它建）。
 *
 * 这里只管「有哪些设置、叫什么、什么图标、归哪一组、**在哪台宿主上出现**」——**不掺导航形态**：
 * 菜单怎么摆、点一下怎么换页、返回键画在哪，是各外壳自己的组件
 * （`SettingsShell` 按形态挑 `DesktopSettingsPanel` / `MobileSettingsPanel`）。以前这些和
 * `useIsMobile()` 一起挤在一个 `SettingsPanel` 里，两边的形态都得为对方让路，谁也不好调。
 *
 * ## 三端功能差异靠 `platforms` 声明，别在壳里写 `if (isMobile)`
 *
 * 每一项可以选择只出现在某些宿主上（不写 = 三端都有）。过滤在 `buildSettingsGroups` 里
 * 一次做完，两个壳拿到的都只是「这台宿主该有的项」—— 于是「手机版不显示 X」是一行声明，
 * 不是散在三个宿主里的三处条件。
 *
 * 当前唯一的差异项是**快捷键**：手机版只有软键盘 + 偶尔的外接键盘，没有键位可配，
 * 列出来只会让人点进去发现「这里跟我没关系」。
 *
 * 新增一个设置项：这里登记一行 + `SettingsContent` 里加一个分支。
 */
import {
  Archive,
  Bell,
  Bot,
  Box,
  Cpu,
  Gauge,
  HardDrive,
  Keyboard,
  Mic,
  Palette,
  Plug,
  Puzzle,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  Users,
  type LucideIcon
} from 'lucide-react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { appUpdateAvailable } from '@fizz/agent-kit/shared/lib/app-update'
import type { SettingsPlatform, SettingsTabId } from '@fizz/agent-kit/features/settings/types'
import { t } from '@fizz/i18n'

export interface SettingsSection {
  id: SettingsTabId
  label: string
  icon: LucideIcon
  /**
   * 这一项在**哪些宿主**上出现。不写 = 三端都有；写了就是白名单。
   * @see SettingsPlatform
   */
  platforms?: SettingsPlatform[]
}

export interface SettingsGroup {
  title: string
  items: SettingsSection[]
}

/**
 * 这台宿主上的分组菜单。
 *
 * 过滤只做一层：白名单不匹配的项从组里摘掉，**整组摘空时连分组标题一起收走**
 * （否则菜单里会剩一个孤零零的标题）。两个壳都只认这个结果，别在壳里再筛一遍。
 */
export function buildSettingsGroups(app: AgentApp, platform: SettingsPlatform): SettingsGroup[] {
  return allSettingsGroups(app)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (item.platforms && !item.platforms.includes(platform)) return false
        // 「关于与更新」只有实现了 appUpdate 桥的打包版（桌面 / 安卓原生壳）才有；
        // web、手机 hosted 网页版与扩展都没有更新能力，不显示这一项。
        if (item.id === 'about' && !appUpdateAvailable()) return false
        return true
      })
    }))
    .filter((group) => group.items.length > 0)
}

/**
 * 「打开设置时落在哪一项」的兜底：指定的这一项在当前宿主上**不存在**时（例如手机版被
 * 传了 `shortcuts`）退回菜单第一项，而不是渲染一个菜单里没有、内容区空白的页面。
 */
export function resolveInitialTab(groups: MenuLike, want?: string): string {
  const ids = groups.flatMap((group) => group.items.map((item) => item.id))
  return want && ids.includes(want) ? want : (ids[0] ?? 'general')
}

/**
 * 这一项在菜单里吗。
 *
 * 入参只要求「有 items、每项有 id」—— 内置分组（`SettingsGroup`）与手机壳合并宿主扩展项
 * 之后的导航分组（`SettingsNavGroup`）都能直接传。两个壳判断「带分组进来时要不要直接
 * 落到二级页」用的是同一个口径，别各写一份 `some(...)`。
 */
export function hasSettingsTab(groups: MenuLike, id: string): boolean {
  return groups.some((group) => group.items.some((item) => item.id === id))
}

/** 上面两个函数的入参形状（只关心 id，不关心 label / icon） */
type MenuLike = readonly { items: readonly { id: string }[] }[]

/**
 * 分组菜单：按功能域分组，让用户按「想改什么」找，而不是在一长串 AI 项里翻。
 *
 * - 基础：日常使用偏好（通用 / 外观 / 快捷键 / 语音）；
 * - 终端：本机终端偏好（SSH 主机在活动栏「主机」功能区）；
 * - AI 模型与智能体：AI 的默认行为、模型、子智能体、CLI 智能体与 ACP 智能体；
 * - AI 能力与扩展：MCP（内置历史回溯、内置浏览器）、技能、插件；
 * - 运行与数据：运行环境（容器）、用量、历史会话。
 *
 * 数字类后缀（模型 / MCP / 技能）现算 —— 菜单每次渲染都重建，不需要缓存。
 */
function allSettingsGroups(app: AgentApp): SettingsGroup[] {
  return [
    {
      title: t('基础'),
      items: [
        { id: 'general', label: t('通用'), icon: SlidersHorizontal },
        { id: 'default-file-openers', label: t('默认打开方式'), icon: Puzzle },
        // 外观（配色主题 / 明暗 / 强调色）是**内置**分组，不再由各宿主自己拼：
        // 手机版原来把它塞在 extraGroups 里、web / desktop 藏在左下角菜单，同一个功能两套入口。
        { id: 'appearance', label: t('外观'), icon: Palette },
        // 通知独立成页：结束通知 / 系统通知权限 / 通知音效。
        { id: 'notifications', label: t('通知'), icon: Bell },
        // 快捷键：**手机版没有**（只有软键盘，键位无从谈起，见文件头）。桌面 / web 保留。
        {
          id: 'shortcuts',
          label: t('快捷键'),
          icon: Keyboard,
          platforms: ['desktop', 'web']
        },
        // 语音输入：模型下载 / 引擎选择 / 推理设备。桌面端必须在这里下模型才用得上
        // （Electron 里浏览器识别是死的，走的是本机模型转写，见 features/settings/VoiceTab）
        { id: 'voice', label: t('语音'), icon: Mic },
        // 「SSH 主机」不在这里：它已经升格成活动栏里的「主机」功能区（清单在侧栏、
        // 表单在 features/hosts/HostDialog），设置页只管本机终端偏好。
        { id: 'terminal', label: t('终端'), icon: SquareTerminal }
      ]
    },
    {
      title: t('AI'),
      items: [
        // 「AI 通用」= 只作用于 AI 的默认行为（命令沙箱 / 并发 / 步数 / 折叠 / 审批超时 /
        // 重试 / 上下文压缩），见 `AiPreferencesTab`。放第一项：先定「这套 AI 怎么干活」，
        // 再看接什么模型、派什么子智能体。
        { id: 'ai-prefs', label: t('AI 通用'), icon: SlidersHorizontal },
        { id: 'models', label: t('模型 ({count})', { count: app.models.length }), icon: Cpu },
        // 子智能体独立成页：内置三项也支持编辑 / 恢复默认（不可删除），自定义的增删改也在这里。
        { id: 'subagents', label: t('子智能体'), icon: Users },
        { id: 'cli-agents', label: t('CLI 智能体'), icon: SquareTerminal },
        { id: 'acp', label: t('ACP 智能体'), icon: Bot },
        { id: 'mcp', label: t('MCP ({count})', { count: app.mcpServers.length }), icon: Plug },
        { id: 'skills', label: t('技能 ({count})', { count: app.skills?.skills.length ?? 0 }), icon: Sparkles },
        // 设置页只管用户级（`~/.fizz/plugins`）那一份，项目自己的插件在侧栏那个项目的
        // 「更多 → 插件」里管。也不带计数 —— 清单是现拉的，菜单渲染时手里没有这个数。
        { id: 'plugins', label: t('插件'), icon: Puzzle }
      ]
    },
    {
      title: t('运行与数据'),
      items: [
        // 容器型项目的运行环境（镜像）：管的是执行环境本身（docker / 镜像构建）。
        // 导航上叫「运行环境」而不是「容器」：将来还会有别的运行形态，且「容器」在用户眼里
        // 更像一个具体技术名词，不如「运行环境」直白（tab id 仍是 `container`，别跟着改）
        { id: 'container', label: t('运行环境'), icon: Box },
        // 从「通用」拆出的高风险 / 低频配置：独立成页，避免混在日常偏好里。
        { id: 'remote-access', label: t('远程访问'), icon: Shield },
        // 项目目录与主机 / 脚本导入导出共用一个入口，内容页内分为两个设置组。
        { id: 'data', label: t('数据与存储'), icon: HardDrive },
        { id: 'usage', label: t('用量'), icon: Gauge },
        // 「历史会话」（归档）：存量数据，放最后（日常不常来）。
        // ⚠️ **不带条数**：这个数字随归档 / 删除实时变，导航项宽度一变整列菜单就重排。
        { id: 'history', label: t('历史会话'), icon: Archive },
        { id: 'about', label: t('关于与更新'), icon: RefreshCw }
      ]
    }
  ]
}
