/** 侧栏第三行：已有 Git 信息优先，否则显示会话自己的模型，再回落到助手身份；绝不借用全局默认。 */
import { findModelEntry } from "@fizz/workspace/model-settings";
import type { AiModelConfig } from "@fizz/workspace/model-settings";
import type { ConversationSummary } from "@fizz/workspace";
import type { GitLineInfo } from "./workspace-git-line";

type ConversationTarget = Pick<ConversationSummary, "backend" | "configId" | "modelId">;
type ModelConfig = Pick<AiModelConfig, "id" | "models">;

/** 与悬停详情共用显示名口径；配置已删除仍可显示会话保存的 modelId。 */
export function conversationModelName(
  conversation: ConversationTarget,
  models: readonly ModelConfig[],
): string | null {
  const modelId = conversation.modelId?.trim();
  if (!modelId) return null;
  if (conversation.backend === "acp") return modelId;
  const config = models.find((item) => item.id === conversation.configId);
  return findModelEntry(config?.models, modelId)?.name?.trim() || modelId;
}

export interface ConversationRowMeta {
  kind: "git" | "model" | "agent";
  text: string;
  mono: boolean;
}

export function conversationRowMeta({
  conversation,
  models,
  acpAgents,
  gitLine,
  t,
}: {
  conversation: ConversationTarget;
  models: readonly ModelConfig[];
  acpAgents: readonly { id: string; name: string }[];
  gitLine: GitLineInfo | null;
  t: (key: string) => string;
}): ConversationRowMeta {
  if (gitLine) return { kind: "git", ...gitLine };
  const modelName = conversationModelName(conversation, models);
  if (modelName) return { kind: "model", text: modelName, mono: false };
  const agentName = conversation.backend === "acp"
    ? acpAgents.find((agent) => agent.id === conversation.configId)?.name.trim() || t("外部 Agent（ACP）")
    : t("内置 Agent");
  return { kind: "agent", text: agentName, mono: false };
}
