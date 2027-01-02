// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。
import { Gauge, Layers } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@fizz/ui/popover";
import { Button } from "@fizz/ui/button";
import { Progress } from "@fizz/ui/progress";
import { CHAT_ICON_PILL } from "@fizz/agent-kit/features/chat/composer";
import { cn } from "@fizz/agent-kit/shared/lib/utils";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { DEFAULT_CONTEXT_WINDOW, findModelEntry, resolveEffectiveContextWindow } from "@fizz/workspace/model-settings";
import type { AcpContextUsage } from "@fizz/acp/session-types";
import { isUsableAcpContextUsage, pickAcpContextUsage } from "./acp-context-usage";
import { turnIsAcp } from "@fizz/agent-kit/features/chat/session-backend";

/**
 * 上下文用量圆环：输入框操作行右侧的小环 + 悬停或点击打开的同一张详情卡。
 *
 * 按会话类型分两条数据来源：
 * - **内置 agent（内置）**：分子取最近一条助手消息落盘的 `usage.contextTokens`
 *   —— 就是 `calculateContextTokens`：**最后一次请求上游真实上报的 input + output**
 *   （不是本地按字符估的量）；分母取该会话实际窗口（不超过模型上限）。
 * - **ACP**：分子 / 分母都取 agent 自己上报的 `contextUsage`（session/update 的 usage_update
 *   的 `used` / `size`）。这份数据 `session/load` 拿不到，**没推过就整个不渲染**（不画空环）。
 *
 * 流式进行中显示的是上一完成轮的值，本轮结束后跳到新值；ACP 的 usage_update 是即时的，
 * 收到就会在轮中刷新。
 */
export function ContextRing({ app }: { app: AgentApp }) {
  const t = useT();
  const loadDefaultContextWindow = app.loadDefaultContextWindow;
  const isAcp = turnIsAcp(app);
  const conversation = app.conversations.find(
    (c) => c.id === app.activeConversationId,
  );

  /**
   * 内置 agent 的上限 = **这个会话选中的模型自己配的窗口**（`model.contextWindow`）；
   * 会话可单独调低。模型没单独配就用**兜底窗口**（默认 200k，见 `GET /api/chat/context`）。
   *
   * `windowFromModel` 只用来判断是否需要拉服务端兜底上限。
   * ACP 不用它：窗口由 agent 在上报里给。
   */
  // 跨 Agent 预选仅影响下一条消息，当前上下文用量仍属于已经绑定的模型。
  const target = conversation ?? app.chatTarget;
  const config = app.models.find((m) => m.id === target?.configId);
  const modelId = target?.modelId;
  const configuredWindow = findModelEntry(config?.models, modelId)?.contextWindow;
  const windowFromModel =
    typeof configuredWindow === "number" &&
    Number.isFinite(configuredWindow) &&
    configuredWindow > 0;
  const localContextWindow = resolveEffectiveContextWindow(
    config?.models,
    modelId,
    app.contextWindowOverride,
    app.defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW,
  );
  /**
   * 兜底窗口是**服务端**解析的（环境变量只在那边），挂载时拉一次缓存；`null` 期间先按
   * `DEFAULT_CONTEXT_WINDOW` 画，拉到之后自然重算（`loadDefaultContextWindow` 自己会去重）。
   * 模型配了窗口就不必拉 —— 那一份永远用不上。
   */
  useEffect(() => {
    // ACP 用不到兜底窗口（分母来自 agent 上报的 size），别为它白拉一次
    if (!isAcp && !windowFromModel) void loadDefaultContextWindow();
  }, [isAcp, windowFromModel, loadDefaultContextWindow]);

  /** 内置 agent：上一轮的完整用量 —— 从后往前找第一条带 usage 的助手消息（同时要它的 createdAt） */
  const lastUsageMessage = useMemo(() => {
    for (let i = app.messages.length - 1; i >= 0; i--) {
      const m = app.messages[i];
      if (m.role === "assistant" && m.usage) return m;
    }
    return null;
  }, [app.messages]);
  const lastUsage = lastUsageMessage?.usage ?? null;

  /**
   * 带 `contextUsage` 的助手消息（从后往前找最后一条）。
   *
   * 两条来源共用这一个 memo：ACP 是 agent 上报，内置 agent（内置）是每个工具步骤
   * 边界由服务端估推（见流事件 `context-usage`）—— 两者的落点都是消息上的
   * `contextUsage`，所以这里不需要按 isAcp 分叉。
   */
  const contextUsageMessage = useMemo(() => {
    for (let i = app.messages.length - 1; i >= 0; i--) {
      const m = app.messages[i];
      if (m.role === "assistant" && m.contextUsage) return m;
    }
    return null;
  }, [app.messages]);
  /**
   * 上下文占用的「实时那份」（**仅内置 agent**）：
   * 本轮每个工具步骤边界由服务端估算推来（见流事件 `context-usage`），落点是消息上的
   * `contextUsage`。它比 finish 的发得早，所以用于「一轮之内圆环也跟着走」。
   *
   * ⚠️ 只有当这份比 `lastUsageMessage`（带 `usage` 的助手消息）**严格更新**时才认：
   * 一轮跑完后，finish 的 `usage` 和最后一步的 `contextUsage` 落在**同一条**消息上
   * （同一个 `createdAt`），这份是「最后一步开始前」的估算，比 finish 的权威值略小，
   * 那时必须让 finish 赢 —— 所以判据是 `>` 而不是 `>=`。会话重开后 `contextUsage`
   * 不再回放，自然退到 finish。
   */
  const liveContextUsage =
    contextUsageMessage &&
    (!lastUsageMessage ||
      contextUsageMessage.createdAt > lastUsageMessage.createdAt)
      ? contextUsageMessage.contextUsage
      : null;
  /**
   * ACP 的分子 / 分母：
   * - 先看**消息上**那份 —— 本轮 agent 推来时 handleFrame 即时写入，最新；
   * - 再退到**会话配置**里那份 —— 服务端持久化过，刷新后即使 `session/load` 回放
   *   不带 `usage_update`，圆环也能画回来。
   *
   * 两份都没有就整个不显示（不画一个永远空的环）；上面两个 useMemo 必须先执行
   * （hooks 顺序），所以这个早退放在它们之后。
   */
  const acpUsageRaw = liveContextUsage ?? conversation?.acpContextUsage ?? null;
  /**
   * 前端兜底：旧服务端 / 历史会话配置里可能还存着瞬时 `used: 0`。
   * 同一会话内遇到非法值（0 / NaN / 非法 size）沿用上一份有效值，避免圆环闪一下 0；
   * 切换会话时清空记忆，避免串会话。
   */
  const acpUsageCacheRef = useRef<{
    conversationId: string | null | undefined;
    usage: AcpContextUsage | null;
  }>({ conversationId: undefined, usage: null });
  const rawAcpUsage = isUsableAcpContextUsage(acpUsageRaw) ? acpUsageRaw : null;
  const sameConversation =
    acpUsageCacheRef.current.conversationId === app.activeConversationId;
  const acpUsage = pickAcpContextUsage(
    rawAcpUsage,
    sameConversation ? acpUsageCacheRef.current.usage : null,
  );
  acpUsageCacheRef.current = {
    conversationId: app.activeConversationId,
    usage: acpUsage,
  };
  /*
   * ACP：两份都没有、或 agent 报了个非法的 size（0 / NaN）就整个不显示。
   * `size` 是分母，为 0 时 `used / size` 会变成 Infinity —— 圆环被顶满、直接判红，
   * 看着像「上下文爆了」，实际只是没数据。
   *
   * 内置 agent 没有这个分支：分母永远有（模型窗口 || 兜底窗口），最多是 `used` 还没来。
   */
  if (
    isAcp &&
    !(acpUsage && Number.isFinite(acpUsage.size) && acpUsage.size > 0)
  )
    return null;
  /**
   * 分子只认 `contextTokens`（`calculateContextTokens` = 最后一次请求的 input + output）。
   * **不要用 `inputTokens`**：那是上游上报的**整轮累计**，多步工具循环下会虚高好几倍
   * （见 `TurnUsage.contextTokens` 的说明）—— 早先拿它当「上下文占用」，圆环就一直是超标的。
   */
  const used = isAcp
    ? (acpUsage?.used ?? null)
    : (liveContextUsage?.used ?? lastUsage?.contextTokens ?? null);
  /** ACP 的窗口取 agent 上报的 size（本地模型配置对 ACP 不适用） */
  const contextWindow = isAcp && acpUsage ? acpUsage.size : localContextWindow;

  // pi 的 footer 是 `(tokens / contextWindow) * 100` 保留一位小数；**不截断**（会真的显示 105.3%）
  const percent = used !== null ? (used / contextWindow) * 100 : null;
  // 弧长只能画 0..1，截断只发生在这里；数字与颜色仍按真实比值（与 pi 的 footer 一致）
  const ratio = percent !== null ? Math.min(1, percent / 100) : null;
  const percentText = percent !== null ? percent.toFixed(1) : null;
  // 颜色档照抄 pi 的 footer：`> 90` 红、`> 70` 琥珀，其余默认（无数据淡灰）
  const tone =
    percent === null
      ? "stroke-muted-foreground/30"
      : percent > 90
        ? "stroke-destructive"
        : percent > 70
          ? "stroke-amber-500 dark:stroke-amber-400"
          : "stroke-muted-foreground";

  /** 圆环几何：r=7 在 18×18 视窗里留给 2.5 描边刚好；弧线从 12 点方向起 */
  const R = 7;
  const CIRC = 2 * Math.PI * R;

  // 整轮累计值只作明细，不能拿来计算窗口占用。
  const usage = (
    <div className="flex flex-col gap-3 text-sm tabular-nums">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <Gauge aria-hidden className="size-4 shrink-0" />
          {t("上下文用量")}
        </span>
        <span className="text-muted-foreground">{percentText === null ? "—" : `${percentText}%`}</span>
      </div>
      {ratio !== null && <Progress value={ratio * 100} aria-label={t("上下文用量")} />}
      <span>{used?.toLocaleString() ?? "—"} / {contextWindow.toLocaleString()} tokens</span>
      {!isAcp && lastUsage && (
        <dl className="flex flex-col gap-1">
          {([
            [t("上轮输入"), lastUsage.inputTokens],
            [t("上轮输出"), lastUsage.outputTokens],
            [t("其中思考"), lastUsage.reasoningTokens],
          ] as const).map(([label, count]) => count != null && (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{count.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );

  return (
    <Popover>
      <PopoverTrigger asChild openOnHover delay={10} closeDelay={100}>
        <button
          type="button"
          className={CHAT_ICON_PILL}
          aria-label={t("上下文用量")}
        >
          <svg viewBox="0 0 18 18" className="size-4 shrink-0" aria-hidden>
            <circle
              cx="9"
              cy="9"
              r={R}
              fill="none"
              strokeWidth="2.5"
              className="stroke-muted-foreground/25"
            />
            {ratio !== null && ratio > 0 && (
              <circle
                cx="9"
                cy="9"
                r={R}
                fill="none"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={`${(ratio * CIRC).toFixed(2)} ${CIRC.toFixed(2)}`}
                transform="rotate(-90 9 9)"
                className={tone}
              />
            )}
          </svg>
        </button>
      </PopoverTrigger>
      {/*
        与「模型 / 权限」那几个下拉保持一套外观：液态玻璃外壳。
        圆环在输入行偏右，`align="end"` 在窄屏上会把卡片顶到视口左缘，
        没有 `collisionPadding` 就紧贴屏幕边。
      */}
      <PopoverContent
        side="top"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        className={cn("w-64 overflow-hidden rounded-xl")}
      >
        <div className="max-h-[calc(100vh_-_4rem)] space-y-2 overflow-y-auto text-xs">
          {usage}
          {/*
            手动压缩只给内置 agent：ACP 的上下文由 agent 自己管，协议里没有压缩这一环。
            与自动压缩共用服务端同一份逻辑，只是触发条件由人点这里。
          */}
          {!isAcp && (
            <Button
              variant="outline"
              size="sm"
              className="w-full justify-start"
              disabled={!conversation || app.messages.length === 0}
              onClick={() => void app.compactConversation()}
            >
              <Layers className="size-3.5" />
              {t("压缩上下文")}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
