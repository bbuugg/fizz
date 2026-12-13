/**
 * 会话行的**悬停详情卡**（侧栏 time line / 已归档两组共用）。
 *
 * 侧栏只有 260px 宽：项目、标题、分支已经占满三行，模型 / 来源这些「看一眼就走」的
 * 信息再塞进去只会把标题挤成两个字。所以它们放在悬停时从**行右侧**弹出的卡片里
 * （`HoverCard` 的 `side="right"`）—— 不占常态宽度，也不打断视线。
 *
 * ## 只显示**真的知道**的东西
 *
 * git 位来自每个项目的探测结果（`app.gitStatus`，由侧栏批量取一次），与行内第三行
 * 共用 `gitLineOf` 的口径：有分支写分支名，远端 / 容器 / 目录不在也写一句状态；
 * 不是 git 仓库就没有这一行（不是仓库没有 git 可讲）。
 * 模型按会话自己的 `backend` / `configId` / `modelId` 解析，**没有「跟随默认」的回退**
 * （见 `AgentConversation` 的字段注释）。解析不出来的一律不画这一行 —— 宁可少一行，
 * 也不要猜一个看起来很像的值。
 *
 * ⚠️ 这里不读 `app.activeConversationId`、也不发请求：卡片是纯展示，数据由行传进来。
 */
import { ArrowRightLeft, Cpu, GitBranch } from "lucide-react";
import { findModelEntry } from "@fizz/contracts/types";
import type { AgentWorkspace } from "@fizz/contracts/agent-api";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { cn } from "@fizz/agent-kit/shared/lib/utils";
import { conversationTitle } from "@fizz/agent-kit/shared/lib/conversation-title";
import { WorkspaceBadge } from "@fizz/agent-kit/features/chat/WorkspaceBadge";
import type { GitLineInfo } from "@fizz/agent-kit/features/chat/workspace-git-line";

/** 网关地址只留主机名：完整 URL 太长，用户认的是域名 */
function providerHost(baseURL: string | undefined): string | null {
  if (!baseURL) return null;
  try {
    return new URL(baseURL).host;
  } catch {
    return baseURL;
  }
}

export function ConversationHoverCard({
  app,
  conversation,
  workspace,
  gitLine,
}: {
  app: AgentApp;
  conversation: AgentApp["conversations"][number];
  /** 所属项目（已被移除时是 undefined：照样显示「已删除的项目」） */
  workspace: AgentWorkspace | undefined;
  /** 第三行那颗 git 位的同一份结果；`null` = 什么都没探测到（不画这一行） */
  gitLine: GitLineInfo | null;
}) {
  const t = useT();
  const isAcp = conversation.backend === "acp";
  const modelConfig = isAcp
    ? undefined
    : app.models.find((config) => config.id === conversation.configId);
  const modelEntry = findModelEntry(modelConfig?.models, conversation.modelId);
  /*
   * 内置会话：模型清单里的显示名（它才是用户认得的那串字），缺了退回 modelId；
   * ACP 会话：`modelId` 是 agent 自己广告的值，没选过就写「默认模型」（那是 agent 侧
   * 的缺省，不是 Fizz 的设置）。
   */
  const modelName = isAcp
    ? (conversation.modelId ?? t("默认模型"))
    : (modelEntry?.name ?? conversation.modelId ?? null);
  const providerName = isAcp
    ? app.acpAgents.find((agent) => agent.id === conversation.configId)?.name
    : modelConfig
      ? (providerHost(modelConfig.baseURL) ?? modelConfig.name)
      : null;
  const projectName = workspace?.name ?? t("（已删除的项目）");

  return (
    <div className="min-w-0 space-y-2">
      <div className="line-clamp-2 break-words text-sm font-medium text-foreground">
        {conversationTitle(conversation.title)}
      </div>
      <div className="space-y-1.5 text-xs text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5">
          <WorkspaceBadge name={projectName} iconData={workspace?.iconData} />
          <span className="truncate">{projectName}</span>
        </div>
        {gitLine && (
          <div className="flex min-w-0 items-center gap-1.5">
            <GitBranch className="size-3.5 shrink-0" />
            <span className={cn("truncate text-[0.6875rem]", gitLine.mono && "font-mono")}>
              {gitLine.text}
            </span>
          </div>
        )}
        {modelName && (
          <div className="flex min-w-0 items-center gap-1.5">
            <Cpu className="size-3.5 shrink-0" />
            <span className="truncate">
              {modelName}
              {providerName ? ` · ${providerName}` : ""}
            </span>
          </div>
        )}
        {conversation.forkedFrom && (
          <div className="flex min-w-0 items-center gap-1.5">
            <ArrowRightLeft className="size-3.5 shrink-0" />
            <span className="truncate">{t("从此签出")}</span>
          </div>
        )}
      </div>
    </div>
  );
}
