// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Select, SelectTrigger } from "@fizz/ui/select";
import { CHAT_ICON_PILL, PermissionPillContent } from "@fizz/agent-kit/features/chat/composer";
import { IconTip } from "@fizz/agent-kit/shared/components/IconTip";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { draftAcpPermissionMode } from "@fizz/agent-kit/shared/lib/permission";

/** ACP 权限档的中文名（pill 的 tooltip / aria / 面板选项共用） */
const ACP_PERMISSION_LABELS = {
  confirm: "每次询问",
  allow: "自动放行本次",
} as const;

/** 档位图标（触发器与面板选项共用；颜色是档位语义，不跟随 hover 染色） */
function AcpPermissionIcon({ mode }: { mode: "confirm" | "allow" }) {
  return mode === "allow" ? (
    <ShieldAlert className="size-3.5 text-amber-600! dark:text-amber-500!" />
  ) : (
    <ShieldCheck className="size-3.5 text-muted-foreground!" />
  );
}

/**
 * ACP 会话的「权限」pill（复用内置权限 pill 的位置与外观；**两档**）。
 *
 * - **每次询问**（缺省）：agent 每次发 `session/request_permission` 都弹确认卡，由你挑；
 * - **自动放行本次**：服务端只选 Agent 提供的 allow_once；缺少时仍弹确认卡，不升级授权。
 *
 * 当前档位存**会话**配置，同时按 Agent 记住选择供下次新建沿用；不覆盖其他已有会话。
 * 一轮运行中切换也有效：服务端在每次
 * `session/request_permission` 到来时现取会话当前的模式，所以切到「自动放行本次」后
 * **本轮后续**的权限请求就不再弹卡（已经挂起等答复的那一张除外）。
 * ⚠️ ACP 没有运行时可设的「权限等级」：agent 自己配成 `deny` 时它根本不发请求，放宽无从谈起
 * —— `allow` 只是把它的 **ask** 变成放行。
 *
 * **草稿页（「开始新对话」，还没有会话）同样常驻**：选中 ACP agent 就要能选这一档。
 * 以前只认会话，于是每开一个新 ACP 会话都得先发出第一条消息、等会话建出来，这颗 pill
 * 才冒出来 —— 第一轮只能在缺省档下跑。草稿的选择记在 `draftAcp.permissionMode` 上，
 * 建会话时随创建请求一起落库（见 `newConversation`），所以第一轮就按用户选的档走。
 *
 * 面板与内置权限共用 `PermissionPillContent`：小标题 + 紧凑单行选项，不带逐项说明；
 * 只统一外观，不改变 ACP 的两档授权语义。
 */
export function AcpPermissionPill({ app }: { app: AgentApp }) {
  const t = useT();
  const conversation = app.conversations.find(
    (c) => c.id === app.activeConversationId,
  );
  /** 草稿页选中 ACP agent 就能选；尚未懒探出 `draftAcp` 时也显示已记住的权限。 */
  const isDraft = !conversation && app.chatTarget?.backend === "acp";
  if (conversation?.backend !== "acp" && !isDraft) return null;
  const draft = isDraft ? app.draftAcp : null;
  const chosen = conversation
    ? conversation.acpPermissionMode
    : app.chatTarget?.backend === "acp" && app.chatTarget.configId
      ? draftAcpPermissionMode(app.chatTarget.configId, draft)
      : null;
  const mode: "confirm" | "allow" = chosen === "allow" ? "allow" : "confirm";
  const onValueChange = (value: string): void => {
    const next: "confirm" | "allow" = value === "allow" ? "allow" : "confirm";
    // 已有会话：立刻落盘并回写清单；草稿页：先记下，建会话时下发
    if (conversation) app.setAcpPermissionMode(next);
    else app.setDraftAcpPermissionMode(next);
  };
  return (
    <Select
      value={mode}
      onValueChange={onValueChange}
    >
      <SelectTrigger
        className={CHAT_ICON_PILL}
        icon={false}
        aria-label={t("权限：{label}", { label: t(ACP_PERMISSION_LABELS[mode]) })}
      >
        {/*
          悬停报「权限：<档名>」。提示挂在触发器**内部**（不是把 SelectTrigger 包起来）：
          一是避免 Tooltip 的 `data-state` 盖掉 Select 的；二是 Select 关闭会把焦点还回
          触发器，包在外层的话提示会跟着那次回焦再弹一次（同 composer 的 PermissionPill）。
          `size-8` 与按钮等大：按钮本身 `p-0`，悬停整个可点区域都出提示。
        */}
        <IconTip label={t("权限：{label}", { label: t(ACP_PERMISSION_LABELS[mode]) })}>
          <span className="flex size-8 items-center justify-center">
            {/* 图标上的 `!` 与内置权限 pill 同一处理：压掉 `CHAT_ICON_PILL` 的
                `hover:[&_svg]:text-primary`，让档位语义色（琥珀 = 自动放行）在 hover 时不变 */}
            <AcpPermissionIcon mode={mode} />
          </span>
        </IconTip>
      </SelectTrigger>
      <PermissionPillContent
        options={(["confirm", "allow"] as const).map((value) => ({
          value,
          label: t(ACP_PERMISSION_LABELS[value]),
          icon: <AcpPermissionIcon mode={value} />,
        }))}
      />
    </Select>
  );
}
