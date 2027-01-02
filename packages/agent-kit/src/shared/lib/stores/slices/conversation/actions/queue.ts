/**
 * action 层：queue。叶子层 —— action 之间只通过 `get().xxx()` 互相调用，
 * 内部助手一律从 ctx 拿，internals 不会反过来依赖它。
 */
import type { QueuedMessage } from "@fizz/workspace/message-types";
import { ApiError } from "@fizz/agent-client/api";
import { textOf } from "@fizz/agent-kit/shared/lib/parts";
import { fileRefsOfParts } from "@fizz/agent-kit/shared/lib/attachments";
import { errorMessage, nextLocalId } from "@fizz/agent-kit/shared/lib/stores/shared";
import type { ConvInternals } from "../internals/context";
import { saveQueue, saveQueuePaused } from "../storage";
import { t } from '@fizz/i18n';
import type { ConversationSlice } from "../types";

export function createQueueActions(
  ctx: ConvInternals,
): Pick<
  ConversationSlice,
  "enqueueMessage" | "removeQueuedMessage" | "updateQueuedMessage" | "moveQueuedMessage" | "moveQueuedMessageBy" | "sendQueuedMessage" | "sendSteer" | "clearQueuedMessages" | "removeSteer" | "cancelSteer" | "moveSteer" | "moveSteerBy" | "setQueuePaused"
> {
  const {
    get,
    api,
    readSlice,
    writeSlice,
    syncSteerOrder,
    patchQueue,
    syncQueueToServer,
    flushQueueWrites,
    hasPendingQueueWrites,
    beginQueueTransition,
    runRound,
    resyncStartedQueueTurn,
    resolveConvId,
    scopedSettingsOf,
  } = ctx;

  return {
    // ---------- 发一轮 ----------
    enqueueMessage: (text, files, scope) => {
      // 分屏时排队也要排到本标签的会话：`send` 会把本标签的会话 id 传进来
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      /**
       * 把**这一刻**的模型目标冻进队列项。队列轮由服务端在上一轮收尾后派发，若那时
       * 才按会话落盘解析，切模型的 PATCH 可能还没到（或排在串行队列后面），就会用旧
       * 模型跑。带上目标后与前台发送走同一条请求解析路径，切完模型入队的消息即用新模型。
       * 没有会话 / 目标失效（如被删）时不带，服务端自然回落会话落盘值。
       */
      const { chatTarget, acpOverrides, reasoningEffort, contextWindow } = scopedSettingsOf(conversationId);
      const item: QueuedMessage = {
        id: nextLocalId("q"),
        text,
        createdAt: Date.now(),
        ...(files && files.length > 0 ? { files } : {}),
        ...(chatTarget ? { target: { ...chatTarget } } : {}),
        ...(chatTarget?.backend === 'builtin' ? { reasoningEffort, contextWindow: contextWindow ?? null } : {}),
        ...(acpOverrides ? { acpOverrides } : {}),
      };
      patchQueue(conversationId, [
        ...readSlice(conversationId).queuedMessages,
        item,
      ]);
    },
    /**
     * 暂停 / 恢复队列自动发送。
     *
     * 暂停只掐「一轮结束后自动顶下一条」这条链：正在跑的那轮不动，队列原样留着，
     * 用户手动「直接发送」也不受影响。
     * 恢复时若本会话空闲就立刻开跑 —— 点「启动」是显式动作，走 `force` 不然会被
     * 自己刚写下的 `queuePaused: false` 之外的判断绕住（语义上也该无视暂停）。
     */
    setQueuePaused: (paused, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      if (readSlice(conversationId).queuePaused === paused) return;
      writeSlice(conversationId, (s) => ({
        ...s,
        queuePaused: paused,
        ...(!paused ? { queuePausedReason: null } : {}),
      }));
      saveQueuePaused(conversationId, paused);
      const queue = readSlice(conversationId).queuedMessages;
      syncQueueToServer(conversationId, queue, queue, [{ type: "pause", paused }]);
      if (!paused) get().pump(conversationId, { force: true });
    },
    removeQueuedMessage: (id, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      patchQueue(
        conversationId,
        readSlice(conversationId).queuedMessages.filter((m) => m.id !== id),
      );
    },
    updateQueuedMessage: (id, text, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      patchQueue(
        conversationId,
        readSlice(conversationId).queuedMessages.map((m) =>
          m.id === id ? { ...m, text } : m,
        ),
      );
    },
    /**
     * 拖拽排序：把 `id` 这一条**挪到 `beforeId` 前面**（`beforeId` 为空 = 挪到最后）。
     *
     * 为什么收两个 id 而不是整个数组：拖拽时 react-dnd 的 `hover` 会连续触发，
     * 组件闭包里攥着的数组那时可能是旧的，让它自己算好下标再传过来等于按错的基准
     * 插。下标一律由这里从**最新的**队列里算。
     */
    moveQueuedMessage: (id, beforeId, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId || id === beforeId) return;
      const queue = readSlice(conversationId).queuedMessages;
      const from = queue.findIndex((m) => m.id === id);
      if (from < 0) return;
      const next = queue.slice();
      const [moved] = next.splice(from, 1);
      // 目标可能也被移走了：从**移完之后**的数组里找它的新位置
      const to = beforeId ? next.findIndex((m) => m.id === beforeId) : -1;
      next.splice(to < 0 ? next.length : to, 0, moved);
      patchQueue(conversationId, next);
    },
    /**
     * ↑ / ↓ 按钮微调（触屏设备拖不动，见 ChatPanel 的 QueuedRow）：`id` 这一条在队列里
     * 相对移动 `delta` 位（-1 = 往前提一位 = 更早发出）。越界（已是第一条 / 最后一条）不动。
     *
     * 为什么不复用 `moveQueuedMessage`：那是「挪到某一条前面」的语义，而「往下挪一位」
     * 得拿后一条反过来调它（`move(next.id, id)`），读起来反直觉。下标照样由这里从最新队列算。
     */
    moveQueuedMessageBy: (id, delta, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      const queue = readSlice(conversationId).queuedMessages;
      const from = queue.findIndex((m) => m.id === id);
      if (from < 0) return;
      const to = from + delta;
      if (to < 0 || to >= queue.length) return;
      const next = queue.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      patchQueue(conversationId, next);
    },
    /**
     * 发送队列里的一条：
     * - **本轮在跑** → 当插话递给服务端收件箱（下一个工具步骤边界停下当前步骤后注入，
     *   行上转圈直到生效）；成功后才把它移出队列、转进 `pendingSteers`；
     * - **本轮没跑** → 直接开新一轮（同以前的「立刻发送」）。失败时把它放回队尾。
     *
     * 返 `true` = 已经提交（入了收件箱或开了新一轮）；`false` = 被拦下（没连上 /
     * 服务端不接受），调用方据此收掉行上的转圈。
     */
    sendQueuedMessage: async (id, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return false;
      const api = get().getApi();
      if (!api) return false;
      try {
        do {
          await flushQueueWrites(conversationId);
        } while (hasPendingQueueWrites(conversationId));
      } catch (err) {
        get().setError(errorMessage(err));
        return false;
      }
      if (get().getApi() !== api) return false;
      const item = readSlice(conversationId).queuedMessages.find((m) => m.id === id);
      if (!item) return false;
      // 手动拍板要发：失败暂停的标记解除
      writeSlice(conversationId, (s) => ({ ...s, queuePausedReason: null }));

      /**
       * 跑着 → 插话。**先等投递结果再出队**：这样行上的转圈能一直转到收件箱确认，
       * 失败时条目原样留在队列里（用户不会看见「点了一下就没了」）。
       */
      if (get().runningConversations[conversationId]) {
        const finishTransition = beginQueueTransition(conversationId);
        try {
          const { message } = await api.steer(
            conversationId,
            item.text,
            item.files ?? [],
            item.id,
          );
          if (get().getApi() !== api || !get().slices[conversationId]) return false;
          const previous = readSlice(conversationId).queuedMessages;
          const next = previous.filter((m) => m.id !== id);
          // 同一次提交完成两种行的切换，不能先删再加，让 auto 高度中间短一帧。
          writeSlice(conversationId, (s) => ({
            ...s,
            queuedMessages: next,
            pendingSteers: s.pendingSteers.some((m) => m.id === message.id) || s.messages.some((m) => m.id === message.id)
              ? s.pendingSteers : [...s.pendingSteers, message],
          }));
          saveQueue(conversationId, next);
          syncQueueToServer(conversationId, next, previous);
          return true;
        } catch (err) {
          // 409：投递到一半这一轮刚好结束。与 `steer` 同款回落，但先看队列泵有没有
          // 已经顶上别的消息 —— 有就让它继续留在队列里按序发，别再并发开一轮。
          if (err instanceof ApiError && err.status === 409) {
            if (get().runningConversations[conversationId]) return true;
            if (
              !readSlice(conversationId).queuedMessages.some((m) => m.id === id)
            )
              return true;
            let started: Awaited<ReturnType<typeof api.pumpConversationQueue>>;
            try {
              do {
                await flushQueueWrites(conversationId);
              } while (hasPendingQueueWrites(conversationId));
              if (get().getApi() !== api) return false;
              if (get().runningConversations[conversationId] ||
                !readSlice(conversationId).queuedMessages.some((m) => m.id === id)) return true;
              started = await api.pumpConversationQueue(conversationId, { id, force: true });
            } catch (pumpError) {
              get().setError(errorMessage(pumpError));
              return false;
            }
            if (!started.started) return false;
            patchQueue(
              conversationId,
              readSlice(conversationId).queuedMessages.filter((m) => m.id !== id),
            );
            resyncStartedQueueTurn(conversationId);
            return true;
          }
          get().setError(errorMessage(err));
          return false;
        } finally {
          finishTransition();
        }
      }

      // 没在跑：交给服务端按该 id 派发，避免与自然收尾时的自动泵发生竞态。
      let started: Awaited<ReturnType<typeof api.pumpConversationQueue>>;
      try {
        started = await api.pumpConversationQueue(conversationId, { id, force: true });
      } catch (pumpError) {
        get().setError(errorMessage(pumpError));
        return false;
      }
      if (!started.started) return false;
      patchQueue(
        conversationId,
        readSlice(conversationId).queuedMessages.filter((m) => m.id !== id),
      );
      resyncStartedQueueTurn(conversationId);
      return true;
    },
    /**
     * 立刻发送一条还没发出去的插话（行的 ➤）：与 `sendQueuedMessage` 同款 ——
     * 只有本轮不在跑时才可点（跑着时那颗钮是禁用的），把这条从「插入中」列表摘掉，
     * 再**按普通消息起新一轮**（文本 + 附件一起带走）。
     *
     * 为什么不是「让它立刻在边界生效」：收件箱只活在活跃 run 上。能点到这颗钮就说明
     * 那一轮已经结束了（用户停止 / 报错 / 断线），服务端早没有这条插话了 —— 此时唯一
     * 有意义的动作就是把它当新消息发出去。剩下的遗留条目会在 `runRound` 里转入待发送队列。
     */
    sendSteer: (messageId, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId || get().runningConversations[conversationId]) return;
      const item = readSlice(conversationId).pendingSteers.find(
        (m) => m.id === messageId,
      );
      if (!item) return;
      const text = textOf(item);
      const files = fileRefsOfParts(item.parts);
      if (!text && files.length === 0) return;
      writeSlice(conversationId, (s) => ({
        ...s,
        pendingSteers: s.pendingSteers.filter((m) => m.id !== messageId),
      }));
      void get()
        .runRound(text, files, undefined, conversationId)
        .then((started) => {
          // 没能开跑（没选模型 / 没连上…）：把它放回列表，别让用户刚写的话凭空消失
          if (!started) {
            writeSlice(conversationId, (s) => ({
              ...s,
              pendingSteers: [...s.pendingSteers, item],
            }));
          }
        });
    },
    /** 清空待发送队列（一并解除失败暂停的标记；服务端那份同步覆盖为空） */
    clearQueuedMessages: (scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      writeSlice(conversationId, (s) => ({ ...s, queuePausedReason: null }));
      patchQueue(conversationId, [], [{ type: "clear" }]);
    },
    removeSteer: async (messageId, scope) => {
      const conversationId = resolveConvId(scope);
      const api = get().getApi();
      if (!api || !conversationId) return false;
      // 停止后的遗留项已不在服务端收件箱，可仅清理本地；运行中必须等权威确认。
      if (!get().runningConversations[conversationId]) {
        writeSlice(conversationId, (s) => ({ ...s, pendingSteers: s.pendingSteers.filter((m) => m.id !== messageId) }));
        return true;
      }
      try {
        const result = await api.removeSteer(conversationId, messageId);
        if (get().getApi() !== api || !get().slices[conversationId]) return false;
        if (!result.removed) {
          writeSlice(conversationId, (s) => ({ ...s, pendingSteers: s.pendingSteers.filter((m) => m.id !== messageId) }));
          get().setError(t('插话已生效，无法撤回。'));
          return false;
        }
        writeSlice(conversationId, (s) => ({ ...s, pendingSteers: s.pendingSteers.filter((m) => m.id !== messageId) }));
        return true;
      } catch (err) {
        get().setError(errorMessage(err));
        return false;
      }
    },
    cancelSteer: async (messageId, scope) => {
      const conversationId = resolveConvId(scope);
      const api = get().getApi();
      if (!api || !conversationId) return false;
      let finishTransition: (() => void) | undefined;
      try {
        do { await flushQueueWrites(conversationId) } while (hasPendingQueueWrites(conversationId));
        if (get().getApi() !== api || !get().slices[conversationId]) return false;
        finishTransition = beginQueueTransition(conversationId);
        const result = await api.removeSteer(conversationId, messageId, true);
        if (get().getApi() !== api || !get().slices[conversationId]) return false;
        if (!result.removed || !result.queuedMessage) {
          if (!result.removed) writeSlice(conversationId, (s) => ({ ...s, pendingSteers: s.pendingSteers.filter((m) => m.id !== messageId) }));
          get().setError(t('插话已生效，无法撤回。'));
          return false;
        }
        const item = result.queuedMessage;
        writeSlice(conversationId, (s) => ({
          ...s,
          pendingSteers: s.pendingSteers.filter((m) => m.id !== messageId),
          queuedMessages: s.queuedMessages.some((m) => m.id === item.id) ? s.queuedMessages : [...s.queuedMessages, item],
        }));
        // 服务端已经原子入队，不能再发 enqueue/reorder 覆盖其它客户端新添的顺序。
        saveQueue(conversationId, readSlice(conversationId).queuedMessages);
        return true;
      } catch (err) {
        get().setError(errorMessage(err));
        return false;
      } finally {
        finishTransition?.();
      }
    },
    /**
     * 重排插话：把 `messageId` 挪到 `beforeId` 前面（`beforeId` 为空 = 挪到最后）。
     *
     * 与队列的 `moveQueuedMessage` 同款：下标一律从**最新的**数组里算 —— 拖拽时 react-dnd
     * 的 `hover` 会连续触发，组件闭包里攥着的数组那时可能是旧的，让它自己算等于按错基准插。
     */
    moveSteer: (messageId, beforeId, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      const list = readSlice(conversationId).pendingSteers;
      const from = list.findIndex((m) => m.id === messageId);
      if (from < 0) return;
      const next = list.slice();
      const [moved] = next.splice(from, 1);
      // 目标可能也被移走了：从**移完之后**的数组里找它的新位置
      const to = beforeId ? next.findIndex((m) => m.id === beforeId) : -1;
      next.splice(to < 0 ? next.length : to, 0, moved);
      writeSlice(conversationId, (s) => ({ ...s, pendingSteers: next }));
      syncSteerOrder(conversationId, next);
    },
    /**
     * ↑ / ↓ 按钮微调（触屏拖不动，见 ChatPanel 的 SortableRow）：这条相对挪 `delta` 位
     * （-1 = 往前提一位 = 更早生效）。越界（已是第一条 / 最后一条）不动。
     */
    moveSteerBy: (messageId, delta, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      const list = readSlice(conversationId).pendingSteers;
      const from = list.findIndex((m) => m.id === messageId);
      if (from < 0) return;
      const to = from + delta;
      if (to < 0 || to >= list.length) return;
      const next = list.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      writeSlice(conversationId, (s) => ({ ...s, pendingSteers: next }));
      syncSteerOrder(conversationId, next);
    },
  };
}
