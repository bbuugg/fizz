import { AlertCircle, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@fizz/ui/dropdown-menu";
import { CHAT_ICON_PILL } from "@fizz/agent-kit/features/chat/composer";
import { Loader } from "@fizz/agent-kit/shared/ai-elements/loader";
import { IconTip } from "@fizz/agent-kit/shared/components/IconTip";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { useT } from "@fizz/agent-kit/shared/lib/language";

/** 只读当前会话 / 当前 Agent+模型的草稿能力，不根据品牌或旧 type 推断语义。 */
function acpModeState(app: AgentApp) {
  const conversation = app.conversations.find((c) => c.id === app.activeConversationId);
  /**
   * 草稿页（还没有会话）上选中的 ACP 目标。**预选进来的目标（上次用过的那个）同样走这里**，
   * 但那时 `draftAcp` 还是空的 —— 预选时刻意不探（探测要起一次 agent 进程，见 store 的
   * `preferredTarget`），改由本组件显示时懒探一次。
   */
  const target = app.chatTarget;
  const isDraftAcp = !conversation && target?.backend === "acp" && !!target.configId;
  const draft = !conversation && target?.backend === "acp" && target.configId && app.draftAcp &&
    app.draftAcp.agentId === target.configId && app.draftAcp.modelId === target.modelId
      ? app.draftAcp : null;
  const agentId = conversation?.backend === "acp" ? conversation.configId : draft?.agentId;
  const agent = app.acpAgents.find((a) => a.id === agentId);
  const modeOption = conversation?.acpModes ?? draft?.modes;
  const modes = modeOption?.configId ? modeOption : undefined;
  const chosen = draft?.mode ?? modes?.current;
  const currentId = modes?.available.some((mode) => mode.id === chosen) ? chosen : modes?.current;
  const loading = !!draft?.loading || (!!conversation && !!app.acpConfigLoading);
  const error = draft?.error ?? (conversation ? app.acpConfigError : null);
  /** 选了 ACP 目标、但这份（agent + 模型）的档位还没探过 / 探的是别的 → 该懒探一次 */
  const needsProbe = isDraftAcp && !draft;
  return { conversation, draft, agent, modes, currentId, loading, error, needsProbe };
}

/** 草稿页是否等着探测 ACP 档位（导出给测试用；界面里只由 `AcpModePill` 使用） */
export function draftAcpNeedsProbe(app: AgentApp): boolean {
  return acpModeState(app).needsProbe;
}

/** 模式使用中性名称，原样展示 ACP 提供的选项；与权限、思考档互不替代。 */
export function AcpModePill({ app }: { app: AgentApp }) {
  const state = acpModeState(app);
  if (!state.agent) return null;
  // 换会话 / 模型 / 通道 / 候选项就丢弃旧菜单和保存状态，不能复用旧闭包。
  const key = JSON.stringify([state.conversation?.id, state.agent.id,
    state.conversation?.modelId ?? state.draft?.modelId, state.modes?.configId,
    state.modes?.available.map((mode) => mode.id)]);
  return <AcpModeControl key={key} app={app} state={state} />;
}

function AcpModeControl({ app, state }: { app: AgentApp; state: ReturnType<typeof acpModeState> }) {
  const t = useT();
  const [switching, setSwitching] = useState(false);
  const switchingRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const agentId = app.chatTarget?.backend === "acp" ? app.chatTarget.configId : undefined;
  const modelId = app.chatTarget?.backend === "acp" ? app.chatTarget.modelId : undefined;
  const probe = app.probeDraftAcp;
  /**
   * 懒探：**只在这颗 pill 真要显示时**才起一次 agent 进程。
   *
   * 预选（上次用过的外部 Agent）不会在打开新对话页时就探 —— 那等于每次开页白起一个
   * 进程。探测结果按 agent + 模型缓存在 store 里（`draftAcpCache`），同一个目标只探一次；
   * 探测中 / 探测失败也会写回 `draftAcp`（带 `loading` / `error`），`needsProbe` 随之为
   * false，不会重复触发。
   *
   * 放在这里（而不是外层 `AcpModePill`）是因为外层会被直接调用取 `key`（见测试），
   * 那里不能有 hook。
   */
  useEffect(() => {
    if (!state.needsProbe || !agentId) return;
    void probe(agentId, modelId);
  }, [state.needsProbe, agentId, modelId, probe]);
  const { conversation, agent, modes, currentId, loading, error } = state;
  if (!agent) return null;

  if (loading || error) {
    const message = loading ? t("正在读取这个外部 Agent 的模式…") : t("读取模式失败：{error}", { error: error ?? t("未知错误") });
    return <IconTip label={message}>
      <span className="inline-flex" role={loading ? "status" : "alert"}>
        <button type="button" disabled className={CHAT_ICON_PILL} aria-label={message} aria-busy={loading}>
          {loading ? <Loader size={14} className="shrink-0 text-muted-foreground" />
            : <AlertCircle aria-hidden className="size-3.5 shrink-0 text-destructive" />}
        </button>
      </span>
    </IconTip>;
  }
  if (!modes?.available.length) return null;
  const currentMode = modes.available.find((mode) => mode.id === currentId);
  const label = currentMode ? t("模式：{name}", { name: currentMode.name ?? currentMode.id }) : t("模式");
  const disabled = switching || modes.available.length === 1 || (!conversation && app.creatingConversation);

  const select = async (modeId: string): Promise<void> => {
    if (disabled || switchingRef.current || !alive.current || modeId === currentId ||
        !modes.available.some((mode) => mode.id === modeId)) return;
    if (!conversation) {
      app.setDraftAcpMode(modeId);
      return;
    }
    switchingRef.current = true;
    setSwitching(true);
    try {
      const res = await app.setAcpAgentMode(agent.id, conversation.id, modeId);
      if (!res.ok && alive.current) toast.error(t("切换模式失败：{error}", { error: res.error ?? t("未知错误") }));
    } catch (error) {
      if (alive.current) toast.error(t("切换模式失败：{error}", { error: error instanceof Error ? error.message : t("未知错误") }));
    } finally {
      switchingRef.current = false;
      if (alive.current) setSwitching(false);
    }
  };

  return (
    <DropdownMenu>
      <IconTip label={currentMode?.description ? `${label}：${currentMode.description}` : label}>
        <DropdownMenuTrigger asChild>
          <button type="button" className={CHAT_ICON_PILL} disabled={disabled} aria-label={label} aria-busy={switching}>
            {switching ? <Loader size={14} className="shrink-0 text-muted-foreground" />
              : <SlidersHorizontal aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
          </button>
        </DropdownMenuTrigger>
      </IconTip>
      <DropdownMenuContent side="top" align="start" sideOffset={6} className="min-w-56">
        <DropdownMenuRadioGroup aria-label={t("模式")} value={currentId ?? undefined}
          onValueChange={(modeId) => void select(modeId)}>
          {modes.available.map((mode) => (
            <DropdownMenuRadioItem key={mode.id} value={mode.id}
              disabled={disabled} title={mode.description ?? mode.name ?? mode.id}>
              <span className="truncate">{mode.name ?? mode.id}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
