// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。
import { Loader2, Paperclip, Pencil, SendHorizontal, Undo2, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useConfirm } from "@fizz/agent-kit/shared/components/ConfirmProvider";
import { fileRefsOfParts } from "@fizz/agent-kit/shared/lib/attachments";
import { textOf } from "@fizz/agent-kit/shared/lib/parts";
import { SortableRow } from "@fizz/agent-kit/shared/components/SortableRow";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { plainTextOfComposer } from "@fizz/agent-kit/shared/lib/composer-doc";
import type { AgentChatMessage } from "@fizz/workspace/message-types";
import { ExpandableRowText } from "@fizz/agent-kit/features/chat/ExpandableRowText";
import { RowIconButton } from "@fizz/agent-kit/features/chat/RowIconButton";
import { PENDING_ROW_CLASS, PENDING_TEXT_CLASS } from './queue-list';

/**
 * 插话列表的拖拽类型：与队列**刻意分开** —— 两种东西的排序意义不同（队列决定「本轮结束后
 * 依次发」的顺序，插话决定「下一个工具步骤边界谁先被消费」），跨列表拖拽没有语义，
 * 靠类型隔离让两张列表互不接受对方的拖拽。
 */
const STEER_ITEM_TYPE = "pending-steer";
/**
 * 插话（「插话中」）列表的一条：排序与按钮都与队列行**同一套**（同一个 `SortableRow`、
 * 同一个 `RowIconButton`）—— 跑着时右侧 ↶ 可取消插话退回队列，取消中才转圈；
 * 停下来后变成 ➤ 立刻发送，✎ 编辑写回输入框、✕ 移除。
 *
 * 已投递还未生效时必须让取消入口可见（尤其手机没有 hover），不能把它画成禁用 loading。
 * 本轮结束时仍没被消费（停止 / 报错 / 断线）换成 ➤，把这条当新一轮发出去。
 *
 * 附件标识：插话也带附件（见 `SteerInput.files`），只有附件、没写文字的插话否则会显示成一句空话。
 */
export function SteerRow({
  item,
  canTouch,
  running,
  app,
  onEdit,
}: {
  item: AgentChatMessage;
  /** 触屏设备：HTML5 拖拽起不动，改由把手自己扛 */
  canTouch: boolean;
  /** 本轮是否在跑（跑着 = 等边界生效，显示 loading；停下来才给 ➤ 立刻发送） */
  running: boolean;
  app: AgentApp;
  onEdit?: (item: AgentChatMessage) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const cancel = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await app.cancelSteer(item.id) }
    finally { busyRef.current = false; setBusy(false) }
  };
  const fileCount = fileRefsOfParts(item.parts).length;
  // 给人看的一版：粘贴块的围栏剥掉、点名链接还原成 `@路径`（发送仍用原始 parts）
  const body = plainTextOfComposer(textOf(item)) || (fileCount > 0 ? t("（仅附件）") : t("（空消息）"));
  /** 移除前二次确认（同队列删除）：移除 = 这条既不会在边界注入、也不会被发出去，误点即丢 */
  const confirm = useConfirm();
  const onRemove = useCallback(async (): Promise<void> => {
    const ok = await confirm({
      title: t("移除这条插话？"),
      description: (
        <span className="whitespace-pre-wrap break-words">{body}</span>
      ),
      confirmLabel: t("移除"),
      destructive: true,
    });
    if (ok && !busyRef.current) {
      busyRef.current = true;
      setBusy(true);
      try { await app.removeSteer(item.id) }
      finally { busyRef.current = false; setBusy(false) }
    }
  }, [app, body, confirm, item.id, t]);
  return (
    <SortableRow
      id={item.id}
      dragType={STEER_ITEM_TYPE}
      canTouch={canTouch}
      className={PENDING_ROW_CLASS}
      moveTo={(draggedId, beforeId) => app.moveSteer(draggedId, beforeId)}
    >
      <ExpandableRowText text={body} className={PENDING_TEXT_CLASS} />
      {fileCount > 0 ? (
        <span
          className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground"
          title={t("这条插话带了 {count} 个附件，会在边界与文字一起注入", { count: fileCount })}
        >
          <Paperclip className="size-3" />
          {fileCount}
        </span>
      ) : null}
      {/* 跑着时可撤回到队列，操作中转圈；本轮结束后 ➤ 按普通消息发出去。 */}
      {running ? (
        <RowIconButton
          onClick={() => void cancel()}
          disabled={busy}
          tip={t('取消插话，退回队列')}
          label={t('取消插话，退回队列')}
          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />}
        </RowIconButton>
      ) : (
        <RowIconButton
          onClick={() => app.sendSteer(item.id)}
          disabled={busy}
          tip={t("立刻发送这一条（作为新一轮的普通消息）")}
          label={t("立刻发送这一条")}
          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <SendHorizontal className="size-3.5" />
        </RowIconButton>
      )}
      {onEdit ? (
        <RowIconButton
          onClick={() => onEdit(item)}
          disabled={busy}
          tip={t("编辑并写回输入框（附件一起回显）")}
          label={t("编辑这条插话")}
          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <Pencil className="size-3.5" />
        </RowIconButton>
      ) : null}
      <RowIconButton
        onClick={() => void onRemove()}
        disabled={busy}
        tip={t("移除（还没生效：不再发给 agent，也不再发出去）")}
        label={t("移除这条插话")}
        className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
      >
        <X className="size-3.5" />
      </RowIconButton>
    </SortableRow>
  );
}
