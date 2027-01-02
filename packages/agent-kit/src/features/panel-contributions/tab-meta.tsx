"use client";

import { useCallback, useSyncExternalStore } from 'react';
import {
  Cloud,
  FileCode2,
  FolderOpen,
  MessageCircleQuestion,
  MessageSquare,
  MessageSquarePlus,
  Network,
  CalendarClock,
  FolderTree,
  Puzzle,
  ScrollText,
  Settings,
  ShieldQuestion,
  SquareTerminal,
} from 'lucide-react'
import { t } from '@fizz/i18n'
import { useLanguage } from '@fizz/agent-kit/shared/lib/language'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { conversationTitle } from '@fizz/agent-kit/shared/lib/conversation-title'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { TypingBubble } from '@fizz/agent-kit/features/chat/TypingBubble'
import { AcpAgentIcon } from '@fizz/agent-kit/shared/components/AcpAgentIcon'
import { getActivity, useActivities } from '@fizz/agent-kit/shared/lib/conversation-activity'
import {
  getTabDecoration,
  getTabDecorationsVersion,
  subscribeTabDecorations,
} from '@fizz/agent-kit/shared/lib/tab-decorations'
import {
  getTerminalStatus,
  getTerminalStatusVersion,
  subscribeTerminalStatus,
} from '@fizz/agent-kit/shared/lib/terminal/terminal-registry'
import {
  hostIdOfTabKey,
  isFilesTabKey,
  isHostTabKey,
  isLocalTabKey,
  isLogsTabKey,
  isPluginTabKey,
  isScriptsTabKey,
  isSettingsTabKey,
  isSftpTabKey,
  isTriggersTabKey,
  isTunnelTabKey,
  sftpHostIdOfTabKey,
} from '@fizz/agent-kit/shared/lib/panel-tabs'
import {
  getToolTab,
  getToolTabsVersion,
  subscribeToolTabs,
} from '@fizz/agent-kit/shared/lib/tool-tabs'
import type { SshHostConfig } from '@fizz/workspace/host-types'
import {
  conversationOfTab,
  useConversationTabsVersion
} from '@fizz/agent-kit/features/chat/conversation-tabs'
import type { PanelTabMetaProps } from '@fizz/agent-kit/shell/layout/panel-view/registry'
import type { TabMeta } from '@fizz/agent-kit/shell/layout/panel-view/types'

/**
 * 标签的展示信息。
 *
 * 按 key 的类型分别取源：
 * - 对话标签 → 标签 store 里它指向的会话（草稿 = 「新对话」），名字取会话列表里的标题
 *   （会话被重命名 / 首条消息自动定标题都跟着走）。指向变了 store 会换一次状态引用，
 *   所以这里重新读得到新名字；
 * - 主机标签 → **优先**读主机清单（改名能实时反映），清单里没有了（主机被删）就退回
 *   打开时记在登记表里的快照 —— 标签不会突然变成一串 uuid；
 * - 本机终端 → 登记表里的快照（`终端 N` / 目录）。
 */
/** 会话标题还在等清单时的骨架占位（标签条只渲染骨架条，文案只用于提示与可访问性） */
function loadingConversationMeta(): TabMeta {
  return {
    label: t('加载中…'),
    title: t('加载中…'),
    icon: <MessageSquare className="size-3.5 shrink-0" />,
    canRename: false,
    loading: true
  }
}

export function useTabMeta(): (key: string) => TabMeta {
  const language = useLanguage()
  const { app } = useAppContext()
  /** 插件界面清单：标签条上要显示插件声明的图标与名字（数据来自服务端，不在前端算） */
  const pluginSurfaces = usePluginSurfaces(app)
  useConversationTabsVersion()
  // 标签名可能被就地改（设置面板换分组 / 用户给标签起别名），而登记表自己不发通知。
  // 不订阅这个版本号，标签条会一直停在旧名字上，直到下一次由别的原因触发的重渲染。
  useSyncExternalStore(subscribeToolTabs, getToolTabsVersion, getToolTabsVersion)
  /**
   * 会话运行态：标签图标要跟着「在跑 / 等你点头」变（与侧栏 `AgentSidebar` 同一份数据源，
   * 服务端广播的，与当前打开哪条会话无关）。
   */
  useActivities()
  /**
   * 终端存活：登记表（`terminal-registry`）是**拉取式**的（`isAlive()` 不会触发重渲染），
   * 靠这条版本号订阅才能在进程退出那一刻把绿点换成红点。
   */
  useSyncExternalStore(subscribeTerminalStatus, getTerminalStatusVersion, getTerminalStatusVersion)
  /** 外部装饰（插件 / 标签内容方写进来的图标与状态点，见 `tab-decorations.ts`） */
  useSyncExternalStore(
    subscribeTabDecorations,
    getTabDecorationsVersion,
    getTabDecorationsVersion
  )
  const baseMeta = useCallback(
    (key: string): TabMeta => {
       // 会话标签：指向哪条会话由会话功能维护，`null` 是新对话内容状态
       const conversationId = conversationOfTab(key)
       if (conversationId === null) {
         // 刷新后会话清单未到时先挂骨架；等清单回来再落成「新对话」或绑定的会话标题
         if (!app.conversationsLoaded) {
           return loadingConversationMeta()
         }
         return {
           label: t('新对话'),
           title: t('新对话（初始页）'),
           icon: <MessageSquarePlus className="size-3.5 shrink-0" />,
           canRename: false
         }
      }
      if (isHostTabKey(key)) {
        const hostId = hostIdOfTabKey(key)
        // 主机标签只由 SSH 主机开出来（本机终端走 `local:` 标签），按 kind 收窄
        const host = app.sshHosts.find(
          (h): h is SshHostConfig => h.kind !== 'local' && h.id === hostId
        )
        const snapshot = getToolTab(key)
        return {
          label: host?.name ?? snapshot?.label ?? t('主机'),
          title: host
            ? `SSH · ${host.username}@${host.host}:${host.port}`
            : (snapshot?.title ?? t('主机已从清单里删除')),
          icon: <Cloud className="size-3.5 shrink-0" />
        }
      }
      if (isSftpTabKey(key)) {
        // SFTP 标签：标签名与主机名同步（改名后已开的标签也跟着变），图标与主机区分开
        const hostId = sftpHostIdOfTabKey(key)
        const host = app.sshHosts.find(
          (h): h is SshHostConfig => h.kind !== 'local' && h.id === hostId
        )
        const snapshot = getToolTab(key)
        return {
          label: host ? `${host.name} ${t('文件')}` : (snapshot?.label ?? t('文件')),
          title: host
            ? `SFTP · ${host.username}@${host.host}:${host.port}`
            : (snapshot?.title ?? t('主机已从清单里删除')),
          icon: <FolderOpen className="size-3.5 shrink-0" />
        }
      }
      if (isLocalTabKey(key)) {
        const tool = getToolTab(key)
        return {
          label: tool?.label ?? '终端',
          title: tool?.title ?? '本机终端',
          icon: <SquareTerminal className="size-3.5 shrink-0" />
        }
      }
      if (isTunnelTabKey(key)) {
        // 隧道面板是全局单例，标签名固定；悬停提示带上「绑在服务端那台机器上」的提醒
        //
        // ⚠️ 全局单例的 label / title 是**静态文案**（登记表里存的只是中文原文），
        // 不是主机名那种数据快照 —— 必须在这里 `t()` 现翻，不能直接用 `tool?.label`：
        // 登记表在打开那一刻写死，切语言不会重建它（设置标签就是这么一直是中文的）。
        const tool = getToolTab(key)
        return {
          label: t(tool?.label ?? '隧道'),
          title: t(tool?.title ?? 'SSH 隧道'),
          icon: <Network className="size-3.5 shrink-0" />
        }
      }
      if (isLogsTabKey(key)) {
        // 应用日志面板同样是全局单例（`logs:list`），内部用 Tab 切命名空间
        const tool = getToolTab(key)
        return {
          label: t(tool?.label ?? '日志'),
          title: t(tool?.title ?? '应用日志'),
          icon: <ScrollText className="size-3.5 shrink-0" />
        }
      }
      if (isFilesTabKey(key)) {
        // 文件管理器：全局单例（`files:list`），浏览的是服务端那台机器的整盘
        const tool = getToolTab(key)
        return {
          label: t(tool?.label ?? '文件管理'),
          title: t(tool?.title ?? '文件管理'),
          icon: <FolderTree className="size-3.5 shrink-0" />
        }
      }
      if (isTriggersTabKey(key)) {
        // 定时任务面板也是全局单例（`triggers:list`），名字固定
        const tool = getToolTab(key)
        return {
          label: t(tool?.label ?? '定时任务'),
          title: t(tool?.title ?? '定时任务'),
          icon: <CalendarClock className="size-3.5 shrink-0" />
        }
      }
      if (isScriptsTabKey(key)) {
        // 脚本管理面板同样是全局单例（`scripts:list`），名字固定。
        // 单个脚本的新建 / 编辑是模态框（`ScriptEditDialog`），不占标签。
        const tool = getToolTab(key)
        return {
          label: t(tool?.label ?? '脚本'),
          title: t(tool?.title ?? '脚本'),
          icon: <FileCode2 className="size-3.5 shrink-0" />
        }
      }
      if (isSettingsTabKey(key)) {
        // 设置面板也是全局单例（`settings:list`）。名字固定 —— 它内部有分组菜单，
        // 标签名再跟着当前分组变只会让人以为开了好几条设置
        const tool = getToolTab(key)
        return {
          label: t(tool?.label ?? '设置'),
          title: t(tool?.title ?? '设置'),
          icon: <Settings className="size-3.5 shrink-0" />
        }
      }
      if (isPluginTabKey(key)) {
        const tool = getToolTab(key)
        // 图标优先用这一面声明的 `icon`，没写就回退到插件自己的图标（data URI 只能塞进
        // <img>，绝不拼进 DOM）
        const surface = pluginSurfaces.find(
          (s) => s.pluginId === tool?.pluginId && s.id === tool?.surfaceId
        )
        const icon = surface?.icon ?? surface?.pluginIcon
        const surfaceTitle = surface
          ? localizePluginText(surface.pluginI18n, language, `surface.${surface.id}.title`, surface.title)
          : ''
        return {
          label: tool?.label || surfaceTitle || '插件',
          title: tool?.title || surfaceTitle || '插件界面',
          icon: icon ? (
            <img
              src={icon}
              alt=""
              aria-hidden
              className="size-3.5 shrink-0 object-contain"
            />
          ) : (
            <Puzzle className="size-3.5 shrink-0" />
          )
        }
      }
      if (conversationId === undefined) {
        // 既不是工具标签、也不是对话标签：不该出现，给个中性名字别让标签条空着
        return { label: t('标签'), title: key, icon: <MessageSquare className="size-3.5 shrink-0" /> }
      }
      const conversation = app.conversations.find((c) => c.id === conversationId)
      if (!conversation) {
        /*
         * 刷新后标签先恢复、会话清单还没到（或这条会话稍后才同步进来）：这一段名字未知，
         * 显示骨架条，别先挂个「新会话 / 新对话」再跳成真名字。
         * 会话真的被删时这里也会短暂是骨架，随后由会话清单回收逻辑关掉标签。
         */
        return loadingConversationMeta()
      }
      // ACP 会话的标签用绑定 agent 的品牌图标（与侧栏会话行一致；认不出 → Bot）
      const acpAgent =
        conversation.backend === 'acp'
          ? app.acpAgents.find((a) => a.id === conversation.configId)
          : undefined
      return {
        // 默认标题（`新会话`）按当前语言显示，用户起过的名字原样
        label: conversationTitle(conversation.title) || t('对话'),
        title: conversationTitle(conversation.title) || conversationId,
        icon: acpAgent ? (
          <AcpAgentIcon presetId={acpAgent.preset} command={acpAgent.command} className="size-3.5" />
        ) : (
          <MessageSquare className="size-3.5 shrink-0" />
        )
      }
    },
    [
      app.conversations,
      app.conversationsLoaded,
      app.acpAgents,
      app.sshHosts,
      app.scripts,
      pluginSurfaces,
      language
    ]
  )

  /**
   * 覆盖层：在 `baseMeta` 之上叠三样东西（后者压前者）。
   *
   * 1. **别名**（`label`）—— 用户就地改的名字只存在登记表的 `alias` 里（见 `renameToolTab`），
   *    放在这里盖一层，就不用给那十几个分支各加一次 `alias ??`；
   * 2. **内建运行态**（`icon` / `status`）—— 会话的「在跑 / 等你确认 / 等你回答」与终端的
   *    「活着 / 已退出」。优先级与侧栏 `ConversationRowIcon` 一致：等人 > 在跑 > 类型图标；
   * 3. **外部装饰**（`tab-decorations.ts`）—— 标签内容方 / 插件写进来的东西，优先级最高。
   *
   * ⚠️ 只盖 `label`，不动 `title`：悬停提示要继续说清「这是哪台主机 / 哪个请求」。
   */
  return useCallback(
    (key: string): TabMeta => {
      const meta = baseMeta(key)
      const alias = getToolTab(key)?.alias

      let icon = meta.icon
      let status = meta.status

      /*
       * 会话运行态。运行态表按**会话 id** 记，所以要拿标签指向的会话去查；
       * 草稿（null）与非对话标签恒返回冻结的空态。
       */
      const activity = getActivity(conversationOfTab(key) ?? undefined)
      if (activity.waiting) {
        // 区分两种「等你」：权限申请用盾牌、AI 提问用问号气泡（与侧栏同一套符号）
        const Icon = activity.waiting.kind === 'confirm' ? ShieldQuestion : MessageCircleQuestion
        icon = (
          <Icon
            className="size-3.5 shrink-0 text-amber-500"
            aria-label={t(activity.waiting.kind === 'confirm' ? '等待确认' : '等待回答')}
          />
        )
      } else if (activity.running) {
        /*
         * 打字气泡而不是转圈（与侧栏同一条理由：一屏十几个转圈太晃）。
         * 尺寸用 `!` 压过组件自带的 `size-4`：标签条图标槽是 14px，`className` 是**拼在**
         * 基础类后面的，同权重下谁生效取决于产物里两条规则的先后 —— 只有 `!` 是确定的。
         */
        icon = <TypingBubble className="size-3.5!" />
      }

      /**
       * 终端：连接中黄点、就绪绿点、已退出红点（登记表只在主区域标签上写，侧栏终端不参与）。
       *
       * 「建好进程」≠「连上了」：SSH 握手 / 认证、web 端 WS 建连 + spawn 都要时间，这期间
       * 挂绿点会让人以为已经能敲命令（用户报过）。阶段由 `TerminalPanel` 推，这里只做映射。
       */
      const terminal = getTerminalStatus(key)
      if (terminal) {
        status =
          terminal.phase === 'exited'
            ? { tone: 'error', label: t('终端已退出') }
            : terminal.phase === 'connecting'
              ? { tone: 'waiting', label: t('终端连接中') }
              : { tone: 'ok', label: t('终端运行中') }
      }

      // 外部装饰压在最上面（不传就保留上面算出来的）
      const decoration = getTabDecoration(key)
      if (decoration?.icon !== undefined) icon = decoration.icon
      if (decoration?.status) status = decoration.status

      return { ...meta, label: alias ?? meta.label, icon, status }
    },
    // 语言已由 `baseMeta` 的依赖带进来（`t()` 读的是模块级的当前语言）
    [baseMeta]
  )
}

/** Adapter used by the panel shell; the feature-owned hook keeps all domain metadata outside it. */
export function FeaturePanelTabMeta({ tabKey, children }: PanelTabMetaProps) {
  const getMeta = useTabMeta()
  return children(getMeta(tabKey))
}

// ---------------------------------------------------------------------------
// 分隔条
// ---------------------------------------------------------------------------
