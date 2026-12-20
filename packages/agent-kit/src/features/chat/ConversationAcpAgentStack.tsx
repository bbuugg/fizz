/**
 * 会话行右下角的「这个会话用过的外部 ACP agent」层叠图标。
 *
 * 数据来自 `conversation.acpAgentsUsed`（按首次使用顺序持久化，见
 * `AgentDomain.recordAcpAgentUsed`）：**不遍历消息历史**，内置会话天然没有这份记录。
 *
 * 交互：常态图标叠放（后一个压住前一个的右侧）；指针进入整条会话行（`group/row`）时
 * 逐个向右错开、把整摞展开。展开用 `translate` 而不是 `margin` —— 只向左伸、右缘不动
 * （右对齐），也不改变行内布局宽度，分支 / 模型那一格不会跟着跳。
 */
import type { CSSProperties } from 'react'
import type { AcpAgentView } from '@fizz/contracts/agent-api'
import { AcpAgentIcon } from '@fizz/agent-kit/shared/components/AcpAgentIcon'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

/** 展开时每个图标相对常态多让出的距离（px）：常态重叠 8px，展开后相邻留 2px */
const SPREAD_PX = 10

export function ConversationAcpAgentStack({
  agentIds,
  agents,
  className
}: {
  /** 用过的外部 ACP agent id（按首次使用顺序） */
  agentIds: string[]
  /** 当前的 ACP agent 视图：用来解析名称与品牌图标；已删除的回落 Bot */
  agents: readonly AcpAgentView[]
  className?: string
}) {
  const t = useT()
  if (agentIds.length === 0) return null
  return (
    <span
      data-slot="conversation-acp-agents"
      className={cn('inline-flex shrink-0 items-center', className)}
    >
      {agentIds.map((id, index) => {
        const agent = agents.find((item) => item.id === id)
        const name = agent?.name ?? t('已删除的 Agent')
        // 右缘对齐：最右一颗不动，越靠左的展开时向左错开越多。
        const shift = -(agentIds.length - 1 - index) * SPREAD_PX
        return (
          <IconTip key={id} label={name}>
            <span
              role="img"
              aria-label={name}
              style={{ '--agent-spread': `${shift}px` } as CSSProperties}
              className={cn(
                'relative inline-flex size-4 shrink-0 items-center justify-center transition-transform duration-200 ease-out',
                index > 0 && '-ml-2',
                'group-hover/row:translate-x-[var(--agent-spread)]',
              )}
            >
              <AcpAgentIcon presetId={agent?.preset} command={agent?.command} className="size-4" />
            </span>
          </IconTip>
        )
      })}
    </span>
  )
}
