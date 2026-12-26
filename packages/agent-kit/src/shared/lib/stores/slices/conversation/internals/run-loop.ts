/**
 * 流式运行时：接流 / 收帧 / 断线重接 / 轮次对账 / 跑完一轮。
 *
 * ⚠️ 这里十个函数是**互递归**的（`runRound → attachRun → handleFrame → pump → runRound`），
 * 硬拆只会得到一堆循环 import。「一轮对话推进到哪了」的全部状态机就收在这一个文件里。
 */
import type {
  AgentChatMessage,
  ConversationHistoryResult,
  ChatRunSummary,
  ChatStreamFrame,
  UploadFileRef,
} from "@fizz/contracts/agent-api";
import type { QueuedMessage } from "@fizz/contracts/types";
import { assistantSliceId, buildUserParts } from "@fizz/contracts/agent-api";
import { resolveEffectiveContextWindow } from "@fizz/contracts/types";
import {
  applyEvent,
  textOf,
} from "@fizz/agent-kit/shared/lib/parts";
import { fileRefsOfParts } from "@fizz/agent-kit/shared/lib/attachments";
import { createFrameBatcher } from "@fizz/agent-kit/shared/lib/frame-batch";
import { APP_EVENTS } from "@fizz/agent-kit/shared/lib/app-events";
import { isFizzBrowserToolName } from "@fizz/agent-kit/shared/lib/browser-tool-name";
import { advanceLiveTps } from "@fizz/agent-kit/shared/lib/live-tps";
import { httpStatusOf } from "@fizz/agent-client/api";
import { rememberTarget } from "@fizz/agent-kit/shared/lib/last-target";
import { markNewConversation } from "@fizz/agent-kit/features/chat/conversation-tab-handoff";
import { activeTabKey } from "@fizz/agent-kit/shared/lib/panel-store";
import { errorMessage, nextLocalId } from "@fizz/agent-kit/shared/lib/stores/shared";
import { loadQueue, loadQueuePaused, saveQueue, saveActiveConversationId, saveActiveWorkspaceId } from "../storage";
import { subscribing, reconciling, sleep, sleepReconnect } from "../reconnect";
import { isSteerAssistant } from "../state";
import type { ConvCore } from "./context";
import type { ConvSlice } from "../types";

/** 历史提供顺序；当前轮及更新代次的本地消息仍由直播持有，不能被旧快照覆盖。 */
function mergeHistory(
  history: AgentChatMessage[],
  local: AgentChatMessage[],
  assistantId?: string,
  preserveLocal = false,
  replayIds = false,
): AgentChatMessage[] {
  const localById = new Map(local.map((m) => [m.id, m]));
  // 服务重启后运行中快照可能只含本轮提问。先按真实 id 锚定它在本地的位置，
  // 保住快照缺失的旧历史；不能仅因首条同为 user 就把旧提问当成已覆盖。
  const start = history[0] ? local.findIndex((m) => m.id === history[0].id) : -1;
  const ordered = start > 0 ? [...local.slice(0, start), ...history] : history;
  const known = new Set(ordered.map((m) => m.id));
  /**
   * 「历史覆盖了本地哪一段」不只按 id 认，还要按**位置 + 角色**认。
   *
   * 只按 id 求差有个致命缺口：ACP 的 `session/load` 回放会给消息现编 id
   * （`u-replay-N` / `a-replay-N`），而本地那份仍是原来的 id —— 两边认不出来，本地那
   * 整段历史就被当成「历史里没有的新消息」接在末尾，正好落在这一轮用户消息后面。
   * 界面上就是「刚发出的消息下面又跟了一整套旧对话」，要等这一轮结束走整份替换才复位
   * （用户报的「发出的消息跑到上一条 AI 回复上方」）。服务端 `carryOverIds` 已经在按轮
   * 换回原 id，这里是同一件事的第二道闸：漏了一条路也不至于把历史挂错位置。
   *
   * 三条判据按「身份可信度」从高到低：
   * 1. `replayIds`（旧 ACP transcript 回放）：id 本来就是现编的，同角色序列对得上就认；
   * 2. 统一时间线：id 是稳定身份 —— 只要本地与历史**有任何一个 id 交集**，就老老实实
   *    按 id 求差，绝不按角色猜（否则补回的旧轮次会吞掉恰好同角色的本轮提问和占位）；
   * 3. 一个 id 都对不上（旧会话迁入时 `adoptAcpTimeline` 把整批 id 换成了回放 id）：
   *    按「角色 + 正文」对齐**前缀**，只丢掉被历史覆盖的那一段。这里必须比角色严 ——
   *    同角色不同正文的旧轮次不能吞，本轮乐观提问 / 直播占位也不能被当成旧历史丢掉。
   */
  const covered = (() => {
    if (!ordered.length || !local.length) return 0
    if (replayIds) {
      return local.length >= ordered.length &&
        ordered.every((m, index) => local[index]?.role === m.role)
        ? ordered.length
        : 0;
    }
    const knownIds = new Set(ordered.map((m) => m.id));
    if (local.some((m) => knownIds.has(m.id))) return 0;
    let aligned = 0;
    while (aligned < local.length && aligned < ordered.length) {
      const before = local[aligned];
      const after = ordered[aligned];
      if (before.role !== after.role || textOf(before) !== textOf(after)) break;
      aligned += 1;
    }
    return aligned;
  })();
  return [
    ...ordered.map((m) =>
      preserveLocal || (assistantId && isSteerAssistant(m, assistantId))
        ? localById.get(m.id) ?? m
        : m,
    ),
    ...local.filter((m, index) => index >= covered && !known.has(m.id)),
  ];
}

/**
 * 回放历史与本地是不是「已经是同一份」（本地条数不少于回放，且同位置角色一致）。
 *
 * 回放的消息 id 是现编的（`u-replay-N` / `a-replay-N`），内容再一样，按整份替换写回去也会
 * 把每条消息的 id 换掉：React 把整段历史当新节点重挂载（图片重走骨架、列表跳一下），
 * 观感就是「刚发完消息，一堆历史又出现了一遍」，本轮提问还可能被顶走。
 *
 * 只在本地**已经覆盖**回放时跳过重写；回放更长（本地确实缺消息）仍按权威历史采纳。
 */
function replayCoversLocal(history: AgentChatMessage[], local: AgentChatMessage[]): boolean {
  if (!local.length || !history.length) return false
  return local.length >= history.length &&
    history.every((m, index) => local[index]?.role === m.role)
}

export function createConversationRunLoop(ctx: ConvCore) {
  const {
    set,
    get,
    api,
    readSlice,
    writeSlice,
    markRunning,
    persistTarget,
    syncQueueToServer,
    flushQueueWrites,
    hasPendingQueueWrites,
    refreshConversationQueue,
    guardTarget,
    waitConversationsLoaded,
    resolveConvId,
  } = ctx;

  const recoveries = new Map<string, Promise<boolean>>();
  const messageLoads = new Map<string, object>();

  const attachRun = async (
    conversationId: string,
    opts?: { requestId?: string; assistantId?: string; handoff?: boolean },
  ): Promise<boolean> => {
    const api = get().getApi();
    if (!api || !conversationId) return false;
    // 已经有个循环在接这条会话（自动重接的退避睡眠还没醒 / 正接着）：别重复接 ——
    // 多一条空占位消息是小事，`handleFrame` 是追加式的，回放帧追加两遍会让正文重复
    if (subscribing.has(conversationId)) return true;
    // 只有原 POST 已断开的显式交接可以接管仍标为 streaming 的现场。
    const own = readSlice(conversationId);
    if (!opts?.handoff && own.streaming && own.request && !own.request.controller.signal.aborted)
      return true;
    subscribing.add(conversationId);
    try {
      let requestId = opts?.requestId ?? "";
      /** `GET /api/chat/active` 探到的这条 run（resume 路径不探：调用方把 id 都给全了） */
      let probed: ChatRunSummary | null = null;
      if (!requestId) {
        try {
          const { run } = await api.activeRun(conversationId);
          if (!run) return false;
          requestId = run.requestId;
          probed = run;
        } catch (err) {
          get().setError(errorMessage(err));
          return false;
        }
      }

      // 探测期间也可能开出了本端直播；异步边界之后必须重新检查所有权。
      if (get().getApi() !== api) return false;
      const current = readSlice(conversationId);
      if (!opts?.handoff && current.streaming && current.request && !current.request.controller.signal.aborted)
        return true;

      /**
       * 占位消息：服务端落盘的历史里还没有这条助手消息，回放的帧要往它上面追加。
       * 本地已经挂着这一轮的占位（断线续接 / 断线重连）就**复用**，别再 push 一条空的 ——
       * 否则消息列表里会并排出现两条空助手消息。
       */
      const live = readSlice(conversationId);
      const reuseId =
        live.request?.id === requestId && live.request.assistantId &&
        live.messages.some((m) => m.id === live.request!.assistantId)
          ? live.request.assistantId
          : null;
      /**
       * id 优先级：本轮自己传的 > 本地已在的同轮占位 > **run 上记的**（发起那一轮的客户端
       * 递上来的）> 现生成。
       *
       * 第三档是「刷新页面 / 另一个标签页接手一条已经在跑的 run」：本地没有占位（历史里还
       * 没这条消息），只能问 run —— 服务端落盘用的就是它，占位沿用同一个 id，收尾换权威
       * 历史时这回放出来的正文才不会整棵重挂载。缺省（老客户端没传）退回自生成，行为同以前。
       */
      const assistantId =
        opts?.assistantId ??
        reuseId ??
        probed?.assistantMessageId ??
        nextLocalId("a");
      /**
       * 占位与否只看「本地**真的**有没有这条助手消息」，不看「调用方传没传 resume」。
       *
       * 曾经写的是 `!reuseId && !resume?.assistantId`，隐含假设「传了 resume 就一定已经有
       * 本地占位」—— 断线续接那条路成立，但**刷新页面**不成立：ACP 会话刷新时本地消息
       * 是空的（进程内快照还会把本轮助手消息摘掉，见 transcript 路由），于是占位不建、
       * 回放的帧在 `handleFrame` 里找不到落点（`liveIndex < 0` 直接返回），整轮正文被
       * 静默丢掉 —— 表现就是「跑到一半刷新，回复不见了，再刷也还是没有」。
       * 服务端那一轮照旧跑完并写进快照，只有刷新到「已跑完」那一刻才靠 `session/load` 补回来。
       */
      const needPlaceholder = !live.messages.some((m) => m.id === assistantId);
      writeSlice(conversationId, (s) => ({
        ...s,
        messages: needPlaceholder
          ? [
              ...s.messages,
              {
                id: assistantId,
                role: "assistant",
                parts: [],
                createdAt: Date.now(),
              },
            ]
          : s.messages,
        streaming: true,
        pendingConfirms: [],
        followupRequests: {},
        retryNotice: null,
        reconnectNotice: null,
        // 接回来的这一轮从零开算实时 TPS（回放期间不累计，见 handleFrame）
        liveTps: null,
        // 作废在途的消息加载：从现在起本地这份「回放现场」是真源
        loadGen: s.loadGen + 1,
        request: s.request && !s.request.controller.signal.aborted
          ? { ...s.request, id: requestId, assistantId }
          : { id: requestId, controller: new AbortController(), assistantId },
      }));
      const controller = readSlice(conversationId).request!.controller;
      // 接回正在跑的会话：侧栏转圈要亮起来（哪怕这不是当前打开的会话）
      markRunning(conversationId, true);

      let attempt = 0;
      /**
       * 接回来的这一轮如果以 error / aborted 收场，同样不许把队列续上（见 runRound
       * 收场的说明）。收场走 `settleRound`，所以信号之外再传一份「停没停」。
       */
      let halted: "error" | "aborted" | null = null;
      for (;;) {
        /**
         * 从这一刻到 `replay-end` 帧之间就是「回放窗口」。`MessageList` 据此把滚动跟随
         * 降级成瞬时贴底（见 chat-surface 的 `replaying`）。
         *
         * ⚠️ 这里**不再顺手清空这一轮的 parts**：清空与重建一起挪到 `flushReplay`（收到
         * `replay-end` 那一刻），否则清空会先落一帧、回放又逐帧长回来 —— 用户看到的就是
         * 「刷新后历史在眼前一帧一帧重演」（用户反馈的「页面上刷刷刷出现很多消息」）。
         */
        writeSlice(conversationId, (s) => (s.replaying ? s : { ...s, replaying: true }));

        /** 回放帧缓冲；`null` = 回放已结束，之后的帧直接进合批器 */
        let replayFrames: ChatStreamFrame[] | null = [];

        /** 真的把一帧交给 store（所有权校验 + 收场原因记录，直播与回放共用一份） */
        const deliver = (frame: ChatStreamFrame): void => {
          if (frame.type === "event" && frame.event?.type === "finish") {
            const reason = frame.event.finishReason;
            if (reason === "error") halted = "error";
            else if (reason === "aborted") halted = "aborted";
          }
          if (get().getApi() === api && readSlice(conversationId).request?.controller === controller)
            handleFrame(conversationId, assistantId, frame);
        };

        /**
         * 这一条连接的帧合批器（见 `lib/frame-batch.ts`）。
         *
         * ⚠️ **必须每次重连各建一个**：上一轮缓冲里的残留不能跨连接漏到下一轮 ——
         * 下一轮开头刚把这一轮的 parts 清空，漏一帧过去就是「回放重建完又被追加一遍」。
         */
        const batch = createFrameBatcher(deliver);

        /**
         * 把攒下的回放帧**一次**落进 store：先清空这一轮已有的 parts、再按序 apply 整批、
         * 最后撤掉 `replaying`。三步在同一个同步块里，React 只合成一次渲染 —— 刷新后
         * 用户看到的是「现场直接以完整形态出现」，而不是逐帧重演。
         *
         * 清空仍在（回放从帧日志**头部**重建，不清会与本地那截重复），只是挪到了这一刻：
         * 回放没走完（连接又断了）就不动本地内容，宁可停在旧画面也不白屏。
         *
         * 插话拆分出的后继助手（`assistantSliceId()` 的形状，见 contracts）也是这一轮的
         * 占位：回放会从帧日志头部重建整轮（含 user-injected 的拆分），不清会把后继段里
         * 已有的 parts 又追加一遍。
         */
        const flushReplay = (): void => {
          const frames = replayFrames;
          if (!frames) return;
          replayFrames = null;
          if (frames.length > 0) {
            writeSlice(conversationId, (s) => ({
              ...s,
              messages: s.messages.map((m) =>
                isSteerAssistant(m, assistantId) ? { ...m, parts: [] } : m,
              ),
            }));
            for (const frame of frames) deliver(frame);
          }
          // `replay-end` 自身只负责撤掉 `replaying`（见 `handleFrame`）
          deliver({ type: "replay-end", requestId });
        };

        try {
          /**
           * 「真的接上了」的信号 = 收到第一个帧（回放从帧日志头部开始，第一帧一定是
           * start 帧）。这一刻就把「连接中断」提示撤掉 —— 以前只有整轮收尾
           * （`settleRound`）才清它，于是重连成功后那条提示会一直挂到本轮结束，
           * 观感就是「已经连上了，提示却不消失」，点「立即重连」也不管用。
           */
          let reconnected = false;
          await api.attachRun(
            requestId,
            (frame) => {
              if (get().getApi() !== api || readSlice(conversationId).request?.controller !== controller) return;
              if (!reconnected) {
                reconnected = true;
                writeSlice(conversationId, (s) =>
                  s.reconnectNotice ? { ...s, reconnectNotice: null } : s,
                );
              }
              /**
               * 回放窗口里的帧先攒着（整批落地，见 `flushReplay`）；`replay-end` 到达时才
               * 一次性写进 store —— 这就是「刷新后不要逐帧重演」的全部机关。
               */
              if (replayFrames) {
                if (frame.type === "replay-end") flushReplay();
                else replayFrames.push(frame);
                return;
              }
              batch.push(frame);
            },
            controller.signal,
          );
          // 流关了：先把缓冲里的尾巴落干净再收场，别让最后几帧等 16ms 的定时器
          flushReplay();
          batch.flush();
          if (readSlice(conversationId).request?.controller !== controller) return true;
          // 流正常关闭 = 收到过 end 帧（服务端把已结束的 run 回放完也会直接 close）
          settleRound(conversationId, controller.signal, halted);
          return true;
        } catch (err) {
          /*
           * 断线也要先把已收到的帧落干净：用户看到的应该是「停在这一刻」，
           * 而不是回退到几帧之前（缓冲里那些帧还没写进 store）。
           * 回放没走完也照样落地（`flushReplay` 自己会先清空再重建）：重接之后下一轮
           * 回放会从头再来一遍，这里先让用户看到断点现场。
           */
          flushReplay();
          batch.flush();
          if (get().getApi() !== api || readSlice(conversationId).request?.controller !== controller) return true;
          // 用户点了「停止」（或睡眠期间点了）：这条流是我们自己断的，照常收场
          if (controller.signal.aborted) {
            settleRound(conversationId, controller.signal, halted);
            return true;
          }
          const status = httpStatusOf(err);
          // 401：token 失效（api 层已顺手触发登出收场）。别重接 —— 越重越乱，
          // 也不写本地现场，`disconnect` 会把 slice 全清掉
          if (status === 401) {
            get().setError(errorMessage(err));
            return true;
          }
          /**
           * 404：run 已经结束并被清理（断线期间跑完了，或 retention 过了）。
           * 这一轮就是结束了 —— 照常收场拉权威历史。以前这里会抛成网络错误，
           * 把 `streaming` 永久留在 true、侧栏一直转圈，用户只能刷新页面。
           */
          if (status === 404) {
            settleRound(conversationId, controller.signal, halted);
            return true;
          }
          /**
           * 其余就是**连接断了**（fetch reject / 流读到一半断），而服务端那轮大概率
           * 还在跑：run 的生命周期不挂在客户端连接上（POST /api/chat 一断，服务端照样
           * 把这一轮跑完并落盘，见 `app/api/chat/route.ts` 顶部）。页面切到后台
           * （标签页冻结 / 电脑休眠 / 网络切换）时 SSE 断得最勤，而这正是任务还在跑的时候。
           *
           * 确认它还活着就退避重接；确认不了（服务端也没这条 run 了）才收场。
           * 以前这里直接把错误抛成「网络错误」，用户只能刷新整页才能接回现场。
           */
          const alive = await peekActiveRun(conversationId);
          if (!alive || alive.requestId !== requestId) {
            settleRound(conversationId, controller.signal, halted);
            return true;
          }
          attempt += 1;
          /**
           * 把**真实原因**打出来。
           *
           * 这条提示以前只报「断了」，排查时看不到到底为什么断（服务端断开 / 客户端帧处理
           * 抛错 / 桥的异常全都长得一样）。`readSseFrames` 已经把「帧处理异常」挡在连接之外
           * （见那里的注释），所以正常情况这里只该出现真正的传输错误；一旦又出现，日志里
           * 这一行就是线索。
           */
          console.warn(
            `[chat] 会话 ${conversationId} 的流断了（第 ${attempt} 次重连，status=${status ?? "无"}）：`,
            err,
          );
          writeSlice(conversationId, (s) => ({
            ...s,
            reconnectNotice: { attempt },
          }));
          await sleepReconnect(conversationId, attempt);
        }
      }
    } finally {
      subscribing.delete(conversationId);
    }
  };

  const handleFrame = (
    conversationId: string,
    assistantId: string,
    frame: ChatStreamFrame,
  ): void => {
    if (frame.type === "start") {
      // start 可能早于会话清单推送。先对齐已确认的绑定，再消费相同的预选，避免接着入队用回旧 Agent。
      const started = frame.userMessage?.agentTarget;
      const pending = readSlice(conversationId).nextAgentTarget;
      const confirmed = pending && started && pending.backend === started.backend &&
        pending.configId === started.configId && pending.modelId === started.modelId;
      if (confirmed) {
        set((state) => ({
          conversations: state.conversations.map((c) => {
            if (c.id !== conversationId || (c.backend === started.backend && c.configId === started.configId)) return c;
            const binding = started.backend === 'acp'
              ? c.acpBindings?.find((b) => b.agentId === started.configId) : undefined;
            return {
              ...c, backend: started.backend, configId: started.configId, modelId: started.modelId,
              acpSessionId: binding?.sessionId, acpModes: binding?.modes, acpOptions: binding?.options,
              acpThoughtLevel: binding?.thoughtLevel, acpContextUsage: undefined,
            };
          }),
        }));
      }
      // 回放 / 服务端确认的 requestId 落回当前轮（stop 用它调 /api/chat/abort）
      writeSlice(conversationId, (s) => {
        let messages = s.messages;
        const user = frame.userMessage;
        // 排队、异端接管和回放没有本地模型快照，以 start 确认的目标为准。
        if (started) {
          messages = messages.map((message) => isSteerAssistant(message, assistantId)
            ? { ...message, agentTarget: started } : message);
        }
        // 服务端队列 / 另一端开跑没有本地乐观提问；历史请求也可能仍是上一轮快照。
        // start 可重放，按权威 id 去重后插在本轮助手之前，不按正文合并、不拆成插话。
        const inserted = !!user && !messages.some((m) => m.id === user.id);
        if (inserted) {
          const index = messages.findIndex((m) => m.id === assistantId);
          if (index >= 0) {
            messages = [...messages.slice(0, index), user, ...messages.slice(index)];
          }
        }
        return {
          ...s,
          messages,
          ...(confirmed && s.nextAgentTarget === pending ? { nextAgentTarget: undefined } : {}),
          request: s.request ? { ...s.request, id: frame.requestId } : s.request,
          /**
           * 服务端（队列泵）替我们开跑的这条用户消息：这不是本地发起的轮次，没有
           * `runRound` 那次落底信号，内容长高时列表不会主动跟到底 —— 用户报过
           * 「队列里那条自动发出去了，消息区没跟着滚到新消息」。
           *
           * 补一次 `scrollResetSeq`：与「自己发的消息」同一口径，layout 阶段直接落底，
           * 顺带把跟随状态重新打开。重放的 start 帧（消息已在）不再 bump，回放不会抖。
           */
          ...(inserted ? { scrollResetSeq: s.scrollResetSeq + 1 } : {}),
        };
      });
      return;
    }
    // confirm 模式下要执行破坏性操作：服务端在此**停住等答复**，
    // 我们把它渲染成一张卡，用户点一下再 POST 回去
    if (frame.type === "confirm" && frame.confirm) {
      const confirm = frame.confirm;
      writeSlice(conversationId, (s) => ({
        ...s,
        pendingConfirms: s.pendingConfirms.some((c) => c.id === confirm.id)
          ? s.pendingConfirms
          : [...s.pendingConfirms, confirm],
      }));
      return;
    }
    if (frame.type === "confirm-resolved" && frame.confirmId) {
      // 别的标签页答复 / 整轮中止：把本地这张卡撤掉
      writeSlice(conversationId, (s) => ({
        ...s,
        pendingConfirms: s.pendingConfirms.filter(
          (c) => c.id !== frame.confirmId,
        ),
      }));
      return;
    }
    // ask：把提问按 toolCallId 存起来，供工具调用卡片渲染；跳过 =
    // 「无问题」用于服务端把提问插到对话流正确位置，但不是待回答态，忽略即可
    if (frame.type === "ask-followup" && frame.followup) {
      const f = frame.followup;
      if (f.toolCallId) {
        writeSlice(conversationId, (s) => ({
          ...s,
          followupRequests: { ...s.followupRequests, [f.toolCallId]: f },
        }));
      }
      return;
    }
    if (frame.type === "ask-followup-resolved" && frame.followupId) {
      // 慢发布：把这条提问对应的栏位撤掉（无 toolCallId 时就按 id 清）
      writeSlice(conversationId, (s) => {
        const hit = Object.entries(s.followupRequests).find(
          ([, v]) => v.id === frame.followupId,
        );
        if (!hit) return s;
        const next = { ...s.followupRequests };
        delete next[hit[0]];
        return { ...s, followupRequests: next };
      });
      return;
    }
    if (frame.type === "replay-end") {
      /**
       * 这条连接的回放放完了：把「正在回放现场」撤掉，滚动跟随恢复成流式的平滑动画。
       *
       * 只写 `replaying`，**不碰 messages，也不动 `reconnectNotice`** ——「接上了」的
       * 提示仍在 `attachRun` 的帧回调里收到第一个帧时就撤（回放整批几毫秒就到，两个
       * 时机的可见差异可以忽略），收场统一由那一轮循环的收尾负责。
       *
       * `runRound` 那条初始 POST 也会收到这条帧（服务端对任何连接都先回放再直播），
       * 那时 `replaying` 本来就是 false，这里按「没在回放就不写」跳过，避免白白多一次
       * store 写入。
       */
      if (readSlice(conversationId).replaying) {
        writeSlice(conversationId, (s) => ({ ...s, replaying: false }));
      }
      return;
    }
    if (frame.type === "end") {
      // SSE 与运行态广播不同步：先记住确认结束的轮次，收场撤掉本地 running 后，
      // 迟到的同轮广播不能再触发完整恢复。只认 end，不把断线或主动断流当成已结束。
      writeSlice(conversationId, (s) => ({ ...s, lastFinishedRequestId: frame.requestId }));
      // 其余收尾统一在 runRound / attachRun 的收场逻辑里做。
      return;
    }
    if (frame.type !== "event" || !frame.event) return;
    const event = frame.event;
    if (event.type === "tool-result" && !event.isError && isFizzBrowserToolName(event.toolName) &&
        typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(APP_EVENTS.browserActive, { detail: { conversationId } }));
    }
    if (event.type === "retry") {
      // 重试有两种，对已渲染内容的处理不同：
      // - 整轮重来：清掉这次尝试的输出（模型从头生成，留着就会正文重复）；
      // - 断点续跑（`resume`）：模型接着失败的那一步跑，已完成的步骤它看得见 —— 全清会
      //   和上下文对不上，只回滚到最后一个已落定的工具结果。
      // 每次重试直接覆盖上一条（`retryNotice` 只有一份，屏幕上永远只留最新一次）。
      writeSlice(conversationId, (s) => ({
        ...s,
        retryNotice: {
          attempt: event.attempt,
          maxRetries: event.maxRetries,
          // 失败原文（限流 / 断网 / 空响应）：界面上挂在次数后的问号 tooltip 里
          ...(event.message ? { message: event.message } : {}),
          ...(event.resume ? { resume: true } : {}),
        },
        messages: s.messages.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                // 与服务端落盘口径一致：成功压缩已经改写模型输入，重试不能抹掉锚点。
                parts: applyEvent(m.parts, event),
              }
            : m,
        ),
      }));
      return;
    }
    if (event.type === "context-usage") {
      // 瞬时 0 / 非法值直接忽略：服务端已经过滤，这里兜底旧服务端 / 帧日志回放。
      if (
        !Number.isFinite(event.used) ||
        !Number.isFinite(event.size) ||
        event.used <= 0 ||
        event.size <= 0
      ) {
        return;
      }
      // 上下文占用快照（`used` / `size`）。两条来源都走这里、同一形状：
      // - **ACP agent** 上报（session/update 的 usage_update）——ACP 拿不到 finish.usage，
      //   圆环的数据只能走它；跨刷新保留的那份由**服务端**写进会话配置（见 chat-turn.ts
      //   的 setAcpContextUsage），客户端不重复这一步。
      // - **内置 agent（内置）** 在每个工具步骤边界估算后推来 —— 圆环因此在一轮之内
      //   也持续更新，而不是只在 finish 时跳一下。
      // 都挂到**本轮 live 助手消息**上（`contextUsage`），圆环优先读它。
      // ⚠️ 悬垂时（没有 live 助手消息，如 attach 时该段已结束）静默跳过即可，
      //    不影响 finish 时那份权威的 `usage.contextTokens`。
      writeSlice(conversationId, (s) => {
        let liveIndex = -1;
        for (let i = s.messages.length - 1; i >= 0; i -= 1) {
          if (isSteerAssistant(s.messages[i], assistantId)) {
            liveIndex = i;
            break;
          }
        }
        if (liveIndex < 0) return s;
        return {
          ...s,
          messages: s.messages.map((message, i) =>
            i === liveIndex
              ? {
                  ...message,
                  contextUsage: {
                    used: event.used,
                    size: event.size,
                    // 消息之外的固定开销只有内置 agent 会带（ACP 没有），没有就别塞 undefined
                    ...(event.base !== undefined ? { base: event.base } : {}),
                  },
                }
              : message,
          ),
        };
      });
      return;
    }
    if (event.type === "user-injected") {
      // 运行中插话被 agent 消费：把 live 助手消息「封口」，把这条 user 消息插到它
      // 后面，再开一条后继助手消息承接后续增量（折叠目标按「最后一条带该前缀的助手
      // 消息」解析 —— 见下方内容增量的落点）。
      //
      // ⚠️ 后继 id 走 contracts 的 `assistantSliceId()`，**服务端落盘用的是同一个推导**
      // （chat-turn 的 persistAssistant）—— 收尾拉权威历史覆盖本地现场时 id 不变，
      // 插话之后的正文才不会整棵重挂载。键是**这条插话消息的 id**（两端共享：服务端
      // POST /api/chat/steer 里生成，这里从事件里拿到），所以不依赖「前面切出了几段」。
      writeSlice(conversationId, (s) => {
        const injected = event.message;
        // 断线重连回放去重（帧日志里有这条 user-injected 时会重放）：消息已在就不再插
        if (s.messages.some((m) => m.id === injected.id))
          return {
            ...s,
            pendingSteers: s.pendingSteers.filter((m) => m.id !== injected.id),
          };
        // 消费即转正：从「插入中」列表出列（发送方那一端维护着它）
        if (s.pendingSteers.some((m) => m.id === injected.id)) {
          s = {
            ...s,
            pendingSteers: s.pendingSteers.filter((m) => m.id !== injected.id),
          };
        }
        let liveIndex = -1;
        for (let i = s.messages.length - 1; i >= 0; i -= 1) {
          const m = s.messages[i];
          if (isSteerAssistant(m, assistantId)) {
            liveIndex = i;
            break;
          }
        }
        if (liveIndex < 0) return s;
        const next = [...s.messages];
        next.splice(liveIndex + 1, 0, injected, {
          id: assistantSliceId(assistantId, injected.id),
          role: "assistant",
          parts: [],
          createdAt: Date.now(),
        });
        return { ...s, messages: next };
      });
      return;
    }
    writeSlice(conversationId, (s) => {
      // 折叠目标 = live 助手消息（原占位，或插话拆分出的最后一个 `-s` 后继）——
      // 插话之后到达的增量必须写进后继那条，否则正文会跑到插话上面去
      let liveIndex = -1;
      for (let i = s.messages.length - 1; i >= 0; i -= 1) {
        if (isSteerAssistant(s.messages[i], assistantId)) {
          liveIndex = i;
          break;
        }
      }
      if (liveIndex < 0) return s;
      return {
        ...s,
        // 走到这里的都是「内容增量 / 错误 / 结束」事件：说明重试后的新尝试已经开始产出内容
        // （或这一轮已结束）—— 把重试提示撤掉，只在重试等待的那一小段可见。
        retryNotice: null,
        // 轮中实时 TPS：只累计直播里真正到达的增量。重连回放是把同一段内容再放一遍，
        // 时间戳全挤在一起算出来没有意义 —— 回放期间保持原值（接回时已置 null）。
        liveTps: s.replaying ? s.liveTps : advanceLiveTps(s.liveTps, event),
        messages: s.messages.map((message, i) =>
          i === liveIndex
            ? {
                ...message,
                parts: applyEvent(message.parts, event),
                // finish 带来的一轮用量统计：立刻展示（跑完还会拉一次服务端权威历史，把它落定）。
                // 服务端把 usage 挂在切片后的最后一段上，两边一致
                //
                // `durationMs` 是没有 token 用量、只有耗时的那些轮次（ACP 全程如此；内置后端
                // 被中止 / 出错时也常常一个 usage chunk 都没收到）：同样当场挂上，否则这轮刚
                // 结束、权威历史还没换下来的这一瞬，折叠条抬头会先退回计数摘要
                ...(event.type === "finish"
                  ? {
                      ...(event.stopReason ? { stopReason: event.stopReason, steps: event.steps, loop: event.loop } : {}),
                      ...(event.usage ? { usage: event.usage } : {}),
                      ...(event.handoff ? { handoff: event.handoff } : {}),
                      ...(event.historyReceipt ? { historyReceipt: event.historyReceipt } : {}),
                      ...(event.durationMs != null
                        ? { durationMs: event.durationMs }
                        : {}),
                      /**
                       * 没有真值、但轮中采到过估算量（目前就是 ACP：它的 finish 从不带
                       * usage）→ 把实时估算收成一份「估算用量」挂到消息上，界面上明确标成
                       * ≈。有 `usage` 时绝不写（真值优先）。
                       *
                       * ⚠️ 读的是**本帧处理前**的 `s.liveTps`：下面那次 `advanceLiveTps`
                       * 对 finish 会返回 null，否则这份估算就没了。
                       */
                      ...(!event.usage && s.liveTps && s.liveTps.outputTokens > 0
                        ? {
                            estimatedUsage: {
                              tps: s.liveTps.tps,
                              outputTokens: s.liveTps.outputTokens,
                            },
                          }
                        : {}),
                    }
                  : {}),
              }
            : message,
        ),
      };
    });
  };

  /** 按会话合并所有恢复入口；只等待历史就绪，接上的 SSE 独立持有整轮生命周期。 */
  const loadConversation = (
    conversationId: string,
    opts?: { resetScroll?: boolean; remoteRequestId?: string },
  ): Promise<boolean> => {
    const existing = recoveries.get(conversationId);
    if (existing) return existing;
    const api = get().getApi();
    if (!api) return Promise.resolve(false);
    // 自动接入可能拿着尚未更新的运行广播。该轮已由本端收到 end，就保留完整现场，
    // 不探测、不亮恢复状态，更不能让空闲 ACP 会话再次 teardown + session/load。
    // 新 requestId 与不带该选项的首次打开 / 手动重载仍走原流程。
    if (opts?.remoteRequestId &&
      get().slices[conversationId]?.lastFinishedRequestId === opts.remoteRequestId)
      return Promise.resolve(true);
    const fresh = !get().slices[conversationId];
    // 发送前的检测 / 唤醒只占发送钮，不是用户主动重载历史：保留消息区现场，
    // 不挂骨架或顶部恢复提示。已在途的显式重载仍共用原 Promise 和原来的展示。
    const showRecovery = !readSlice(conversationId).preparingSend;
    const resetScroll = opts?.resetScroll !== false;
    const generation = readSlice(conversationId).loadGen;
    const current = (): boolean =>
      get().getApi() === api && !!get().slices[conversationId];
    const pending: Promise<boolean> = Promise.resolve().then(async (): Promise<boolean> => {
      let allowQueuePump = false;
      if (fresh) {
        void refreshConversationQueue(conversationId).then(() => {
          if (!current()) return;
          // 队列可能晚于历史到达；只有本次已确认空闲，才允许自动续发。
          if (allowQueuePump && !get().runningConversations[conversationId]) pump(conversationId);
        });
      }
      try {
        let run: ChatRunSummary | null = null;
        let probeError: unknown;
        try {
          // 先查 run 再读历史：探测返回空闲时，后面的历史已经包含刚完成的轮次。
          ({ run } = await api.activeRun(conversationId));
        } catch (err) {
          probeError = err;
        }
        if (!current()) return false;
        if (showRecovery) writeSlice(conversationId, (s) => ({ ...s, recoveryPhase: "syncing" }));
        const fetched = await loadMessages(conversationId, {
          loadError: true,
          keepLoading: true,
          // 历史与落底信号同一次发布，等到 finally 会先画出列表顶部。
          resetScroll,
        });
        if (!current()) return false;
        if (!get().conversationsLoaded) await waitConversationsLoaded();
        if (!current()) return false;
        const conversation = fetched ?? get().conversations.find((c) => c.id === conversationId);
        if (probeError) throw probeError;
        let restored = fetched !== null;
        if (get().runningConversations[conversationId] && !readSlice(conversationId).request)
          return restored;

        if (conversation?.backend === "acp" && conversation.configId && !conversation.unifiedTimeline) {
          const cwd = get().workspaces.find((w) => w.id === conversation.workspaceId)?.path;
          if (!run && conversation.acpSessionId && !cwd) {
            throw new Error("工作区目录不可用，无法恢复会话");
          }
          if (run || (conversation.acpSessionId && cwd)) {
            try {
              if (showRecovery) writeSlice(conversationId, (s) => ({ ...s, recoveryPhase: run ? "syncing" : "restoring" }));
              if (!conversation.unifiedTimeline) {
                const transcript = await api.getAcpTranscript(
                  conversation.configId, conversationId, conversation.acpSessionId ?? "", cwd ?? "",
                );
                if (!current()) return false;
                // 以「读取历史时」的运行态为准，处理探测后恰好结束 / 开出下一轮的窗口。
                if (transcript.run !== undefined) run = transcript.run;
                const active = run;
                writeSlice(conversationId, (s) => {
                  const replaceTranscript = !active && (generation === s.loadGen ||
                    (!s.streaming && !s.messages.some((m) => m.role === "user")));
                  /**
                   * 本地已经覆盖了这份回放（同条数、同角色）就原样保留：回放的 id 是现编的，
                   * 照它重写等于把整段历史换一遍 id —— 界面上「一堆历史又重新出现」，
                   * 本轮提问 / 直播落点也会被挤走（用户报过「发完消息历史被顶上来」）。
                   * 只有本地确实比回放短（缺更早的历史）时才采纳回放。
                   */
                  const messages = replayCoversLocal(transcript.messages, s.messages)
                    ? s.messages
                    : active
                      ? mergeHistory(transcript.messages, s.messages, s.request?.assistantId, generation !== s.loadGen, true)
                      : replaceTranscript ? transcript.messages : s.messages;
                  return {
                    ...s,
                    messages,
                    scrollResetSeq: resetScroll ? s.scrollResetSeq + 1 : s.scrollResetSeq,
                    ...(replaceTranscript ? { loadedUnseenRunId: fetched?.unseenRunId ?? null } : {}),
                    error: null,
                  };
                });
              }
              restored = true;
            } catch (err) {
              if (!run) throw err;
              // 历史暂不可用也不能拦住直播；错误留下供重试，而非静默显示成空会话。
              if (current()) writeSlice(conversationId, (s) => ({ ...s, error: errorMessage(err) }));
              restored = false;
            }
          }
        }
        if (!current()) return false;
        if (run) {
          // 不 await 直播：占位同步建立后即可展示历史，不能让 loading 挂到生成结束。
          void attachRun(conversationId, {
            requestId: run.requestId, assistantId: run.assistantMessageId,
          }).catch((err) => {
            if (current()) writeSlice(conversationId, (s) => ({ ...s, error: errorMessage(err) }));
          });
        } else if (restored && !get().runningConversations[conversationId]) {
          allowQueuePump = true;
          pump(conversationId);
        }
        return restored;
      } catch (err) {
        if (current()) writeSlice(conversationId, (s) => ({ ...s, error: errorMessage(err) }));
        return false;
      } finally {
        if (current()) writeSlice(conversationId, (s) => ({
          ...s,
          loading: false,
          recoveryPhase: null,
        }));
        if (recoveries.get(conversationId) === pending) recoveries.delete(conversationId);
      }
    });
    recoveries.set(conversationId, pending);
    writeSlice(conversationId, (s) => ({
      ...s, error: null,
      ...(showRecovery ? { loading: true, recoveryPhase: "checking" as const } : {}),
      ...(fresh
        ? {
            queuedMessages: loadQueue(conversationId),
            // 用户按下的暂停要跟着会话回来：刷新后静默把攒着的队列全发出去是最糟的错
            queuePaused: loadQueuePaused(conversationId),
          }
        : {}),
    }));
    return pending;
  };

  const loadMessages = async (
    conversationId: string,
    opts?: { loadError?: boolean; resetScroll?: boolean; keepLoading?: boolean },
  ): Promise<ConversationHistoryResult | null> => {
    const api = get().getApi();
    if (!api) return null;
    if (!get().slices[conversationId]) writeSlice(conversationId, (s) => s);
    const gen = readSlice(conversationId).loadGen;
    const token = {};
    messageLoads.set(conversationId, token);
    const current = (): boolean => get().getApi() === api &&
      messageLoads.get(conversationId) === token && !!get().slices[conversationId];
    get().setBusy(true);
    try {
      const previousCursor = readSlice(conversationId).historyCursor;
      const conversation = await api.getConversation(conversationId, previousCursor ?? undefined);
      if (!current()) return null;
      if (readSlice(conversationId).historyCursor !== previousCursor) return null;
      const known = new Set(conversation.messages.map((m) => m.id));
      writeSlice(conversationId, (s) => ({
        ...s,
        // 尚未迁入的旧 ACP 详情没有历史，不能覆盖 transcript；统一时间线直接读本地。
        messages: conversation.backend === "acp" && !conversation.unifiedTimeline
          ? s.messages
          : conversation.historySync?.mode === "append"
            ? appendHistory(
                s.messages, conversation.messages, s,
                s.request?.assistantId, gen !== s.loadGen,
              )
            : conversation.historySync?.mode === "prepend"
              ? [...conversation.messages, ...s.messages]
              : conversation.historySync?.mode === "reset"
                ? s.streaming || s.request || gen !== s.loadGen
                  ? mergeHistory(conversation.messages, s.messages, s.request?.assistantId, gen !== s.loadGen)
                  : conversation.messages
                : s.streaming || s.request || gen !== s.loadGen
                  ? mergeHistory(conversation.messages, s.messages, s.request?.assistantId, gen !== s.loadGen)
                  : conversation.messages,
        ...(conversation.historySync ? {
          historyCursor: conversation.historySync.cursor,
          historyStart: conversation.historySync.start,
          historyTotal: conversation.historySync.total,
          historyEndId: conversation.historySync.mode === "prepend" ? s.historyEndId
            : conversation.messages.at(-1)?.id ?? (conversation.historySync.mode === "reset" ? null : s.historyEndId),
        } : {}),
        pendingSteers: s.pendingSteers.filter((m) => !known.has(m.id)),
        ...((conversation.backend !== "acp" || conversation.unifiedTimeline) && gen === s.loadGen
          ? { loadedUnseenRunId: conversation.unseenRunId ?? null }
          : {}),
        error: null,
        // 旧 ACP 的正文由 getAcpTranscript 单独写入，落底也留到那一次。
        scrollResetSeq: opts?.resetScroll && (conversation.backend !== "acp" || conversation.unifiedTimeline)
          ? s.scrollResetSeq + 1 : s.scrollResetSeq,
      }));
      if (gen === readSlice(conversationId).loadGen) {
        set((state) => ({
          conversations: state.conversations.map((c) => c.id === conversationId ? {
            ...c,
            backend: conversation.backend,
            configId: conversation.configId,
            modelId: conversation.modelId,
            reasoningEffort: conversation.reasoningEffort,
            mcpServerIds: conversation.mcpServerIds,
            browserSettings: conversation.browserSettings,
            collaborationEnabled: conversation.collaborationEnabled,
          } : c),
        }));
      }
      return conversation;
    } catch (err) {
      if (current()) {
        if (opts?.loadError) writeSlice(conversationId, (s) => ({ ...s, error: errorMessage(err) }));
        else get().setError(errorMessage(err));
      }
      return null;
    } finally {
      if (get().getApi() === api) get().setBusy(false);
      if (messageLoads.get(conversationId) === token) {
        messageLoads.delete(conversationId);
        if (get().getApi() === api && get().slices[conversationId] && !opts?.keepLoading && !recoveries.has(conversationId))
          writeSlice(conversationId, (s) => ({ ...s, loading: false }));
      }
    }
  };

  const loadOlderMessages = async (conversationId: string): Promise<number> => {
    const api = get().getApi();
    const slice = get().slices[conversationId];
    if (!api || !slice?.historyCursor || !slice.historyStart || slice.historyLoadingOlder) return 0;
    writeSlice(conversationId, (s) => ({ ...s, historyLoadingOlder: true }));
    try {
      const page = await api.getConversation(conversationId, slice.historyCursor, true);
      if (get().getApi() !== api) return 0;
      const current = get().slices[conversationId];
      if (!current || current.historyCursor !== slice.historyCursor || current.loadGen !== slice.loadGen) return 0;
      if (!page.historySync || !["prepend", "reset"].includes(page.historySync.mode)) return 0;
      const historySync = page.historySync;
      writeSlice(conversationId, (s) => ({
        ...s,
        messages: historySync.mode === "prepend" ? [...page.messages, ...s.messages]
          : s.streaming || s.request ? mergeHistory(page.messages, s.messages, s.request?.assistantId) : page.messages,
        historyCursor: historySync.cursor,
        historyStart: historySync.start,
        historyTotal: historySync.total,
        historyEndId: historySync.mode === "reset" ? page.messages.at(-1)?.id ?? null : s.historyEndId,
      }));
      return page.messages.length;
    } catch (err) {
      writeSlice(conversationId, (s) => ({ ...s, error: errorMessage(err) }));
      return 0;
    } finally {
      if (get().getApi() === api && get().slices[conversationId])
        writeSlice(conversationId, (s) => ({ ...s, historyLoadingOlder: false }));
    }
  };

  const patchQueue = (
    conversationId: string,
    next: QueuedMessage[],
    extra: import('@fizz/contracts/agent-api').ConversationQueueOperation[] = [],
  ): void => {
    const previous = readSlice(conversationId).queuedMessages;
    writeSlice(conversationId, (s) => ({ ...s, queuedMessages: next }));
    saveQueue(conversationId, next);
    syncQueueToServer(conversationId, next, previous, extra);
  };

  /**
   * 本地守卫：这一轮的**目标**（模型配置 / ACP agent）现在还能不能用。
   *
   * 不能用就**就地报错并把悬空的目标清掉**（界面上那颗 pill 因此回到「选择模型」），返回
   * `false`。**绝不回退到清单第一个** —— 那会替用户发出一个他从来没选过的模型。
   *
   * 两个调用点，对「早」的要求不同，所以抽成函数：
   * - `runRound` 在开跑前问（拦住才不会留下一条绑着死目标的空会话）；
   * - `resendMessage` 在**删历史之前**问 —— 编辑重发是先删后发，晚一步用户就白丢一段历史。
   */

  const peekActiveRun = async (
    conversationId: string,
    tries = 3,
  ): Promise<ChatRunSummary | null> => {
    const api = get().getApi();
    if (!api) return null;
    for (let i = 0; i < tries; i += 1) {
      try {
        const { run } = await api.activeRun(conversationId);
        return run;
      } catch {
        if (i < tries - 1) await sleep(500 * (i + 1));
      }
    }
    return null;
  };

  /**
   * 服务端已派发下一轮后的主动对账（不把界面更新完全押在一条推送事件上）。
   *
   * 桌面端状态推送走主进程 WS → IPC 转发，偶发丢 `conversation:started` /
   * `queue-changed` 时，会出现「消息发出去了、队列还显示发送下一条、AI 回复不出现，
   * 切标签/刷新才好」。这里在 `pumpConversationQueue` 返回 `started: true` 后：
   * 1. 重读一次服务端权威队列（移除已派发条目）；
   * 2. 主动探一次 activeRun，本端还没订阅这一轮就 `attachRun` 接上直播/回放。
   * 只接不派发，且 `attachRun` / 状态事件两条路各自去重。
   */
  const resyncStartedQueueTurn = (conversationId: string): void => {
    void refreshConversationQueue(conversationId);
    if (!get().slices[conversationId]) return;
    void (async () => {
      if (get().runningConversations[conversationId]) return;
      const run = await peekActiveRun(conversationId, 2);
      if (!run) return;
      if (get().runningConversations[conversationId]) return;
      if (readSlice(conversationId).streaming) return;
      try {
        await attachRun(conversationId, {
          requestId: run.requestId,
          assistantId: run.assistantMessageId,
        });
      } catch {
        // 接流失败不吞掉队列：状态事件或下次恢复还会再接
      }
    })();
  };

  /**
   * 队列泵：这条会话没在跑且队列非空时，弹出第一条开新一轮（`settleRound` 收尾时也会
   * 再调它，形成「一条接一条」的链式执行）。正在跑 / 队列空都不动。
   *
   * `scope` 不传 = 活跃会话；分屏时非焦点标签的续跑带上自己的 id —— 队列是**那条会话
   * 自己的事**，用户此刻在看哪块不该决定它跑不跑。
   */
  const pump = async (
    scope?: string | null,
    opts?: { force?: boolean },
  ): Promise<void> => {
    const conversationId = resolveConvId(scope);
    if (!conversationId) return;
    const api = get().getApi();
    if (!api) return;
    if (get().runningConversations[conversationId]) {
      if (!opts?.force) return;
      // 显式点击「发送下一条」：本地仍标运行但界面按空闲处理，可能只是上一轮结束的状态
      // 没同步到（推送丢失）。以服务端 activeRun 为准，确认未在跑才清掉陈旧标记继续派发。
      let active: ChatRunSummary | null = null;
      try {
        ({ run: active } = await api.activeRun(conversationId));
      } catch {
        return;
      }
      if (active) return;
      if (get().getApi() !== api) return;
      markRunning(conversationId, false);
    }
    if (readSlice(conversationId).preparingSend) return;
    if (!opts?.force && readSlice(conversationId).queuePaused) return;
    try {
      do {
        await flushQueueWrites(conversationId);
      } while (hasPendingQueueWrites(conversationId));
      // 等待期间可能暂停、开始新一轮或断开；不得拿点击时的旧现场继续派发。
      if (get().getApi() !== api || get().runningConversations[conversationId] || readSlice(conversationId).preparingSend) return;
      if (!opts?.force && readSlice(conversationId).queuePaused) return;
      // 客户端只请求服务端派发；浏览器断开后队列仍由服务端在自然收尾时续发。
      const result = await api.pumpConversationQueue(conversationId, { force: opts?.force });
      if (result.started) resyncStartedQueueTurn(conversationId);
    } catch (err) {
      get().setError(errorMessage(err));
    }
  };

  /**
   * 读服务端上的队列（权威）。返回 null = 拉不到（未连接 / 离线 / 报错），
   * 调用方据此继续用本地缓存 —— 队列降级成「只在本地用」，不弹错误。
   */

  const reconcileDroppedRound = async (
    conversationId: string,
  ): Promise<boolean> => {
    const api = get().getApi();
    if (!api) return false;
    const dropped = readSlice(conversationId).droppedRound;
    if (!dropped) return false;
    const convBackend = get().conversations.find(
      (c) => c.id === conversationId,
    )?.backend;
    if (convBackend === "acp") return false;
    // 采纳的判据要在同一次快照里成立：拿住代次，中途用户又开了一轮（代次 +1）就放弃
    const gen = readSlice(conversationId).loadGen;
    if (reconciling.has(conversationId)) return false;
    reconciling.add(conversationId);
    try {
      for (let i = 0; i < 4; i += 1) {
        try {
          const conversation: ConversationHistoryResult =
            await api.getConversation(conversationId, readSlice(conversationId).historyCursor ?? undefined);
          const live = readSlice(conversationId);
          const messages = conversation.historySync?.mode === "append"
            ? appendHistory(live.messages, conversation.messages, live)
            : conversation.messages;
          const last = messages[messages.length - 1];
          if (
            gen === live.loadGen &&
            !live.streaming &&
            last?.role === "assistant" &&
            (conversation.historySync?.total ?? messages.length) > dropped.baseCount
          ) {
            writeSlice(conversationId, (s) => ({
              ...s,
              messages,
              ...(conversation.historySync ? {
                historyCursor: conversation.historySync.cursor,
                historyStart: conversation.historySync.start,
                historyTotal: conversation.historySync.total,
                historyEndId: conversation.messages.at(-1)?.id ??
                  (conversation.historySync.mode === "reset" ? null : s.historyEndId),
              } : {}),
              droppedRound: null,
              error: null,
            }));
            return true;
          }
          return false;
        } catch {
          if (i < 3) await sleep(1000 * (i + 1));
        }
      }
      return false;
    } finally {
      reconciling.delete(conversationId);
    }
  };

  /**
   * 一帧 SSE → 界面状态。`conversationId` 是这一轮所属的会话（后台轮也写自己的
   * slice），`assistantId` 是这一轮要往里追加 part 的助手消息 id（`runRound` /
   * `attachRun` 创建的那条本地占位助手消息）。
   */

  const runRound = async (
    text: string,
    files?: UploadFileRef[],
    onStarted?: () => void,
    /**
     * 发到哪条会话。不传 = 旧行为（活跃会话）；`null` = 明确「新对话页」→ 建新会话
     * （**不要回落到焦点会话**：分屏时新对话内容旁边可能有另一个会话标签）。
     * 视图层按标签传入（见 `agentAppFrom`），否则非焦点标签发的消息会插到焦点会话里。
     */
    scope?: string | null,
    /** 新对话页发起建会话的标签身份；不得在建会话异步期间重新查询当前草稿。 */
    sourceTabKey?: string,
  ): Promise<boolean> => {
    const api = get().getApi();
    if (!api) return false;
    const trimmed = text.trim();
    if (!trimmed && !(files && files.length > 0)) return false;

    /**
     * 会话的现场（模型 / 思考强度 / MCP）**只有**清单项这一份来源（`scopedSettingsOf`）。
     * 清单还没到时派生不出它自己的选择、会退回草稿那份 —— 那就会带着「上一个新对话页选
     * 的模型」开跑。窗口极窄（刷新后深链秒发），但正是我们在治的那类串台，所以先等一趟
     * （已到就是同步放行，不产生额外往返）。
     */
    if (
      resolveConvId(scope) &&
      !get().conversationsLoaded &&
      get().getApi()
    ) {
      await waitConversationsLoaded();
    }

    /**
     * 这一轮的现场（模型 / 思考强度）取**本会话**那份：从会话清单项派生。必须在建会话
     * 之前算 —— 草稿页要靠它拿到 `chatTarget` 去建会话。
     */
    const draftTabKey = !resolveConvId(scope) ? sourceTabKey : undefined;
    if (draftTabKey && !get().conversationDrafts[draftTabKey]) return false;
    const nextAgentTarget = readSlice(resolveConvId(scope)).nextAgentTarget;
    const scoped = get().scopedSettingsOf(resolveConvId(scope), draftTabKey);

    /**
     * 发之前先确认目标还成立（见 `guardTarget`）。校验必须放在建会话之前，否则会留下
     * 一条绑着死目标的空会话。校验的是**这条会话**的目标，不是焦点会话的。
     */
    if (!guardTarget(scoped.chatTarget)) return false;

    let conversationId = resolveConvId(scope);
    let revealConversation: (() => void) | undefined;
    let finishCreating: (() => void) | undefined;
    try {
      if (!conversationId) {
        const sourceConversationId = resolveConvId(undefined);
        const sourceWorkspaceId = get().activeWorkspaceId;
        // 「开始新对话」页发送即建会话，按当前选择建立首个 Agent 绑定。
        const { chatTarget } = scoped;
        /**
         * 建会话这段空窗要让输入框看得见（发送钮转圈）：ACP 要起外部 agent 进程 +
         * `session/new` 才拿得到会话，几秒钟界面毫无反应，用户会以为没点上而反复点。
         *
         * 档位下发和进程检测也属于发送准备；直到首条消息就绪前始终保留草稿与转圈，
         * 既不闪空态，也不能让重复点击再建一条会话。任何准备失败都在 finally 收尾。
         */
        const setCreating = (creating: boolean): void => {
          if (!draftTabKey) { set({ creatingConversation: creating }); return; }
          set((s) => {
            const draft = s.conversationDrafts[draftTabKey];
            return draft ? { conversationDrafts: { ...s.conversationDrafts, [draftTabKey]: { ...draft, creating } } } : s;
          });
        };
        if (draftTabKey && get().conversationDrafts[draftTabKey]?.creating) {
          // 不能静默丢：上一次点击的建会话还在途中（服务端握手最长 60s），
          // 直接吞掉会表现为「点了发送完全没反应」。给一句提示，用户知道要等。
          get().setError("正在创建会话，请稍候…");
          return false;
        }
        setCreating(true);
        finishCreating = () => setCreating(false);
        conversationId = await get().newConversation(
          undefined,
          undefined,
          chatTarget
            ? {
                backend: chatTarget.backend,
                ...(chatTarget.configId ? { configId: chatTarget.configId } : {}),
                ...(chatTarget.modelId ? { modelId: chatTarget.modelId } : {}),
              }
            : undefined,
          undefined,
          draftTabKey,
          { activate: false },
        );
        if (!conversationId) return false;
        const createdId = conversationId;
        revealConversation = () => {
          // 先有首条消息，再改变可见会话和标签指向；后台完成只绑定原标签，不抢焦点。
          const created = get().conversations.find((c) => c.id === createdId);
          if (created && resolveConvId(undefined) === sourceConversationId &&
            get().activeWorkspaceId === sourceWorkspaceId &&
            (!draftTabKey || activeTabKey() === draftTabKey)) {
            set({ activeWorkspaceId: created.workspaceId, activeConversationId: createdId });
            saveActiveWorkspaceId(created.workspaceId);
            saveActiveConversationId(createdId);
          }
          markNewConversation(createdId, sourceTabKey ?? null);
        };
      }

      if (readSlice(conversationId).preparingSend) return false;
      const conversation = get().conversations.find((c) => c.id === conversationId);
      // 预选了另一个 Agent 时，无需为即将离开的 ACP 绑定恢复进程。
      if (!nextAgentTarget && conversation?.backend === "acp" && conversation.acpSessionId) {
        const id = conversationId;
        const slice = readSlice(id);
        if (slice.preparingSend || slice.streaming || get().runningConversations[id]) return false;
        // 先占发送位，再跨异步边界；重复点击不能排出第二次恢复或第二个 prompt。
        writeSlice(id, (s) => ({ ...s, preparingSend: true, error: null }));
        const current = (): boolean => get().getApi() === api && !!get().slices[id]?.preparingSend;
        try {
          const recovery = recoveries.get(id);
          if (recovery && !(await recovery)) return false;
          if (!current() || readSlice(id).streaming || get().runningConversations[id]) return false;
          const { sessions } = await api.listAcpProcesses();
          if (!current()) return false;
          // 检测往返期间也可能有人点了重载；旧的进程快照不能越过后来开始的恢复。
          const concurrentRecovery = recoveries.get(id);
          if (concurrentRecovery && !(await concurrentRecovery)) return false;
          if (!current()) return false;
          const ready = sessions.some((entry) => entry.agentId === conversation.configId &&
            entry.conversationId === id && entry.alive && entry.sessionId === conversation.acpSessionId);
          if (!ready && !(await loadConversation(id, { resetScroll: false }))) return false;
          // 恢复可能接上另一端正在跑的轮次；保留草稿，让用户决定之后如何发送。
          if (!current() || readSlice(id).streaming || get().runningConversations[id]) return false;
        } catch (err) {
          if (current()) writeSlice(id, (s) => ({ ...s, error: errorMessage(err) }));
          return false;
        } finally {
          if (current()) writeSlice(id, (s) => ({ ...s, preparingSend: false }));
        }
      }
    } finally {
      finishCreating?.();
      // 新会话尚未绑定，切片错误在草稿页不可见；准备失败仍需给用户明确反馈。
      const error = revealConversation && conversationId ? readSlice(conversationId).error : null;
      if (error) get().setError(error);
    }

    /**
     * 内置路：同一个会话**只能有一条本地直播**。
     *
     * 分屏下两个面板能同时拿到同一条会话的输入框，两边都会先通过 `send` 的
     * `runningConversations` 判断、再各写一对乐观消息 —— 第二份最终被服务端的
     * 「启动位」拒掉（409）。与其让它先落两条假消息、再绕一圈回滚，不如在这里就按
     * 「本轮在跑」处理：**转进待发送队列**，内容一个字不丢，本轮自然收尾后自动顶上。
     * （`send` 的入队判断是同步的，这一层是给绕过它 / 两个面板同帧提交兜底。）
     */
    if (readSlice(conversationId).streaming || get().runningConversations[conversationId]) {
      get().enqueueMessage(trimmed, files, conversationId);
      onStarted?.();
      return true;
    }

    const userMessage: AgentChatMessage = {
      id: nextLocalId("u"),
      role: "user",
      // files 在前、text 在后（与服务端落盘同一份 buildUserParts，两端形状才不会漂）
      parts: buildUserParts(trimmed, files),
      createdAt: Date.now(),
    };
    const assistantId = nextLocalId("a");
    const controller = new AbortController();
    // 模型 / 思考强度按会话取（见上面 `scoped`）；其余是全局偏好，仍从 store 现取
    const { chatTarget, reasoningEffort } = scoped;
    // 未显式覆盖时不把客户端的 fallback 塞进请求；由服务端按配置解析模型上限 / 默认兜底。
    // 显式覆盖才随请求发送以覆盖 PATCH 竞态。
    const contextWindow = chatTarget?.backend === "builtin" && scoped.contextWindow != null
      ? resolveEffectiveContextWindow(
          get().models.find((model) => model.id === chatTarget.configId)?.models,
          chatTarget.modelId,
          scoped.contextWindow,
          get().defaultContextWindow ?? undefined,
        )
      : undefined;
    const {
      permissionMode,
      confirmTimeoutMin,
      maxRetries,
      toolCallConcurrency,
      maxSteps,
    } = get();
    // 记下「上次用过的模型」（新会话预选用它；选中时也记一次，见 `setChatTarget`），
    // 并把这次真正发出去的选择写回会话目录（`config.json`）—— 「用某个模型发消息就更新
    // 这个配置的值」。
    if (chatTarget?.configId) {
      rememberTarget(chatTarget);
      /**
       * **目标没变就别再 PATCH 一遍**。
       *
       * 以前每次发送都无条件写：ACP 那条 PATCH 会去 agent 上 `set_model`（要 load 一次原生
       * 会话），跟正在跑的这一轮抢同一条连接 —— 输入框旁那颗模式 pill 会一直转「正在读取
       * 这个外部 Agent 的模式…」，直到本轮结束才回来（用户报过）。目标没变就什么都不用做；
       * 本轮请求本身也带着 backend / configId / modelId，服务端开会话时会应用。
       */
      const stored = get().conversations.find((c) => c.id === conversationId);
      const unchanged = !!stored && stored.backend === chatTarget.backend &&
        stored.configId === chatTarget.configId && stored.modelId === chatTarget.modelId;
      // 运行中预选的跨 Agent 目标随本次请求直接应用，避免 PATCH 与 startTurn 争用启动锁。
      if (!unchanged && !nextAgentTarget) persistTarget(conversationId, chatTarget);
    }
    // 用户消息 + 空助手消息落进**这个会话自己的现场**；从现在起它就是真源
    // 对账基准：这一轮开跑前本地有多少条消息（断线失败后拿它判断服务端有没有存下这一轮）
    const baseCount = readSlice(conversationId).messages.length + (readSlice(conversationId).historyStart ?? 0);
    /**
     * 新一轮开跑时，把上一轮**遗留的插话**转入待发送队列（见 settleRound 的说明：
     * 只有「用户点了停止」与「断线丢了事件」会留下来）。它们已经不在服务端收件箱里，
     * 继续挂在「插入中」列表只会撒谎 —— 那里写着「下个步骤边界生效」，而这一轮它们
     * 根本不会被注入。转入队列则内容不丢，且队列本来就有 ➤ 立刻发送 / 编辑 / 删除。
     */
    const straySteers = readSlice(conversationId).pendingSteers;
    writeSlice(conversationId, (s) => ({
      ...s,
      messages: [
        ...s.messages,
        userMessage,
        {
          id: assistantId,
          role: "assistant",
          ...(chatTarget ? { agentTarget: chatTarget } : {}),
          parts: [],
          createdAt: Date.now(),
        },
      ],
      /**
       * 自己发的消息**必须立刻出现在底部**（用户要求）：bump 一下 scrollResetSeq，
       * 让 Conversation 在本次 commit 的 layout 阶段直接落底，顺带把跟随状态重新打开。
       */
      scrollResetSeq: s.scrollResetSeq + 1,
      streaming: true,
      // 新一轮是全新开跑（不是回放）：万一上一轮的回放窗口没收干净，这里一并复位
      replaying: false,
      // 实时 TPS 从零起算（上一轮的估算不能带到这一轮）
      liveTps: null,
      // 新一轮开始时清掉上一轮残留的审批卡片（上一轮的审批已随落盘的消息给过结论）
      pendingConfirms: [],
      followupRequests: {},
      retryNotice: null,
      // 新一轮开跑：上一轮遗留的待对账断线轮次作废（这一轮的代次已经 +1，对账自然也不会采纳）
      droppedRound: null,
      // 作废在途的消息加载：从现在起本地消息就是真源（流式帧在往里追加）
      loadGen: s.loadGen + 1,
      // 上轮遗留的插话已转交队列（下面 patchQueue），这里一并从「插入中」摘掉
      ...(straySteers.length > 0 ? { pendingSteers: [] } : {}),
      request: { id: "", controller, assistantId },
    }));
    revealConversation?.();
    if (straySteers.length > 0) {
      const adopted: QueuedMessage[] = straySteers.map((message) => {
        const files = fileRefsOfParts(message.parts);
        return {
          id: nextLocalId("q"),
          text: textOf(message),
          createdAt: message.createdAt,
          ...(files.length > 0 ? { files } : {}),
        };
      });
      patchQueue(conversationId, [
        ...readSlice(conversationId).queuedMessages,
        ...adopted,
      ]);
    }
    /**
     * 走到这里就是**确定要发**了：乐观消息已落进本地现场，后面只剩「服务端接不接受」
     * （那属于这一轮的成败，不再是「没发出去」）。草稿区的一次性资源（附件 / 引用）
     * 就是在这里清的 —— 早于这里清等于赌，赌输了用户得把文件重传一遍（见 `send` 的
     * `onStarted` 说明）。
     */
    onStarted?.();
    get().setError(null);
    /** 这一轮是不是「没能开跑」（服务端也没起过 run / 被拒 / 连不上）—— 决定收尾要不要拉权威历史 */
    let failed = false;
    /**
     * 这一轮是不是**被停下**的（服务端给的 `finish` 里 `finishReason !== 'done'`）。
     *
     * 与 `failed` 分开：错误 / 中止的这一轮服务端照样落盘了，收尾仍要拉权威历史；
     * 但它**绝不能触发队列自动续发** —— 用户的要求是「任何手动停止或出错停止，
     * 队列都不自动发」。`finish` 帧到达后还要过一帧合批，检测放在 batch 回调里
     * （那时 finally 还没跑）。
     */
    let halted: "error" | "aborted" | null = null;
    /** 连接断了但服务端那轮还在跑：已经转交 attachRun 续接，收场归它管 */
    let handedOff = false;
    // 这一轮开跑：侧栏在它的会话上转圈（之后切到别的会话也不挪窝）
    markRunning(conversationId, true);
    // 初始页选好的模型：上面建会话时已作为 target 一并落库，这里无需再 PATCH

    /**
     * 这一轮的帧合批器（见 `lib/frame-batch.ts`）：把逐 token 的 delta 攒到一个动画帧
     * 再一次性落进 store，避免「一 token 一次整树渲染」。
     */
    const batch = createFrameBatcher((frame) => {
      if (frame.type === "event" && frame.event?.type === "finish") {
        const reason = frame.event.finishReason;
        if (reason === "error") halted = "error";
        else if (reason === "aborted") halted = "aborted";
      }
      handleFrame(conversationId, assistantId, frame);
    });

    try {
      const requestId = await api.streamChat(
        {
          conversationId,
          text: trimmed,
          /**
           * 这一轮两条消息的 id **由客户端定、服务端沿用**（见 `ChatRequest` 的两个 id 字段）：
           * 收尾时 `loadMessages` 会用服务端权威历史覆盖本地现场，id 一致 React 才不会把
           * 刚跑完这一轮的子树整棵重挂载（观感是「消息列表跳一下 / 图片重走骨架」）。
           */
          userMessageId: userMessage.id,
          assistantMessageId: assistantId,
          // 附件：先经 /api/uploads 上传拿到的引用，服务端转成 file parts 落盘
          ...(files && files.length > 0 ? { files } : {}),
          permissionMode,
          // 审批超时（毫秒）：0 = 不超时；服务端按这个值等用户答复
          confirmTimeoutMs:
            confirmTimeoutMin > 0 ? Math.round(confirmTimeoutMin * 60000) : 0,
          // 模型请求自动重试次数（0 = 不限制）：服务端据此在可重试的请求错误（网络 / 空响应）上重试
          maxRetries,
          // 同一批 tool-call 的并发上限：模型一次返回一大批工具调用时，服务端按这个数排队
          toolCallConcurrency,
          // 一轮最多跑多少步：达到上限后服务端会停下这一轮（即使还有没跑完的工具调用）
          maxSteps,
          // 思考强度：随请求带一份，避免刚切完档、PATCH 还没落盘时这一轮按旧档跑
          ...(chatTarget?.backend !== "acp" && reasoningEffort
            ? { reasoningEffort }
            : {}),
          ...(contextWindow !== undefined ? { contextWindow } : {}),
          ...(scoped.acpOverrides ? { acpOverrides: scoped.acpOverrides } : {}),
          // 选了 ACP agent 就走外部进程（configId 此时是 ACP agent id）
          ...(chatTarget
            ? {
                backend: chatTarget.backend,
                ...(chatTarget.configId
                  ? { configId: chatTarget.configId }
                  : {}),
                // 一份配置带多个模型时，告诉服务端这一轮用哪个
                ...(chatTarget.modelId ? { modelId: chatTarget.modelId } : {}),
              }
            : {}),
        },
        (frame: ChatStreamFrame) => batch.push(frame),
        controller.signal,
      );
      // 流关了：先把缓冲里的尾巴落干净，再写 requestId（收场紧接着会读消息列表）
      batch.flush();
      writeSlice(conversationId, (s) => ({
        ...s,
        request: s.request ? { ...s.request, id: requestId } : s.request,
      }));
    } catch (err) {
      // 断线也要先把已收到的帧落干净：停在「最后一帧」而不是回退几帧
      batch.flush();
      /**
       * ⚠️ 这一轮**没能开跑**时，错误也走消息流，**不再弹输入框上方那条横幅**（用户要求）。
       * 刻意复用 `applyEvent` 的 `error` 事件 —— `⚠️ ` 前缀与 part 形状只在
       * `lib/parts.ts` 里定义一次。服务端对「配置没弄好」这类失败会自己落一条同样的
       * 助手消息（刷新后还在）；连不上服务端时它落不了盘，但本地这条至少能立刻看到。
       */
      if (!controller.signal.aborted) {
        /**
         * 409 = 服务端已经有一条 run 在跑（另一个标签页 / 另一端 / 队列泵刚起来的），
         * 这一轮**没被接住**：用户消息压根没落盘（`startTurn` 在抢启动位时就返回了）。
         *
         * 所以绝不能走下面「断线交接」那条路 —— `attachRun` 接的是**别人那一轮**，
         * 本地这两条乐观消息在收尾拉权威历史时会整条消失（用户看到「发出去了又没了」）。
         * 正确处置是撤回乐观消息、转进待发送队列：内容不丢，那一轮收尾时服务端自己会
         * 把它泵上去（`chat-turn` 的收尾钩子，不依赖本连接还在不在）。
         */
        if (httpStatusOf(err) === 409) {
          writeSlice(conversationId, (s) => ({
            ...s,
            messages: s.messages.filter(
              (m) => m.id !== userMessage.id && m.id !== assistantId,
            ),
          }));
          get().enqueueMessage(trimmed, files, conversationId);
        } else {
          /**
           * 连接断了 ≠ 这一轮没跑。run 的生命周期不挂在客户端连接上（POST /api/chat 一断，
           * 服务端照样把这一轮跑完并落盘，见 `app/api/chat/route.ts` 顶部）—— 页面切到后台
           * （标签页冻结 / 电脑休眠 / 网络切换）时断的正是这条 SSE。
           *
           * 先查一眼：服务端还挂着这条 run 就**转交 attachRun 续接**（复用现在这条占位消息，
           * 断线它会自动重接），而不是把半截现场标成失败。
           */
          const alive = await peekActiveRun(conversationId);
          if (alive) {
            handedOff = true;
            await attachRun(conversationId, {
              requestId: alive.requestId,
              assistantId,
              handoff: true,
            });
          } else {
            failed = true;
            const message = errorMessage(err);
            /**
             * 先把错误渲染出来（马上能看到发生了什么），同时**记下待对账**：服务端那轮
             * 很可能在断线期间跑完并落盘了（`peekActiveRun` 查不到只说明「现在没有在跑的
             * run」—— 它刚结束、或已经被 retention 清掉，两种都查不到）。对账会用服务端
             * 权威历史把这条错误换成真正的回复，不用刷新页面。
             */
            writeSlice(conversationId, (s) => ({
              ...s,
              droppedRound: { baseCount },
              messages: s.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      parts: applyEvent(m.parts, { type: "error", message }),
                    }
                  : m,
              ),
            }));
          }
        }
      }
    } finally {
      // 这一轮已经被接回去了（断线续接）：收场归 attachRun —— 这里复位 streaming /
      // 拉历史 / 顶队列都会把刚接上的现场打乱。
      // ⚠️ 在 finally 里 `return true`（而不是裸 `return`）既保住了「这一轮确实开跑了」的
      // 语义，也保留原来那个副作用：finally 里的 return 会吞掉在途异常（调用方是
      // `void runRound(...)`，抛出去就是 unhandledrejection）。
      if (handedOff) return true;
      // 这一会话的现场复位（streaming / 当前轮 / 审批卡 / 提问表都是它自己的）
      writeSlice(conversationId, (s) => ({
        ...s,
        streaming: false,
        replaying: false,
        request: null,
        pendingConfirms: [],
        followupRequests: {},
        retryNotice: null,
        // 这一轮结束了：圆环旁的实时速度收掉
        liveTps: null,
      }));
      markRunning(conversationId, false);
      // 标题 / 消息数 / 排序都变了，收流后同步一次列表
      try {
        // 收尾清单可能晚于已读推送 / 本地确认，不能用旧快照把红点写回来。
        const before = get().conversations;
        const conversations = await api.listConversations();
        if (get().getApi() === api && get().conversations === before) set({ conversations });
      } catch {
        // 列表刷新失败不影响本轮结果
      }
      /**
       * 用服务端落盘的权威历史覆盖本地（本地是流式期间临时攒的）。
       *
       * ⚠️ **失败的这一轮不能直接拉**：服务端可能压根没存下这条错误（5xx / 连不上），
       * 拉回来只会把刚渲染出来的错误又擦掉。改走对账（`reconcileDroppedRound`）：
       * 它只在服务端**确实多存了这一轮的助手回复**时才采纳，否则保留本地的错误。
       * acp 会话的消息不落本地（服务端历史恒为空）：本地这份就是它的全部展示。
       */
      if (failed) {
        void reconcileDroppedRound(conversationId);
      } else {
        const convBackend = get().conversations.find(
          (c) => c.id === conversationId,
        )?.backend;
        if (convBackend !== "acp") void loadMessages(conversationId);
      }
      /**
       * 自然收尾（没被中止、没出错）才有资格把**这条会话**队列里的下一条顶上来；
       * 用户点了停止（aborted）/ 本轮出错（error）都必须掐住，等他之后手动再发。
       * 手动停止时 `stopConversation` 已经同步置了 `queuePaused`；服务端主动中止
       * （另一标签 / 其他端）与出错则在这里补上，别让队列被错误地续发。
       *
       * **不看焦点**：以前这里要求「必须还是活跃会话」，分屏时在 B 标签排了三条、切回 A
       * 看别的东西，B 的第一轮跑完队列就停在那儿不动了 —— 队列是「我自己会接着跑」的
       * 承诺，与用户此刻看哪块无关。`pump(conversationId)` 会把下一轮也发到 B 上。
       */
      if (!controller.signal.aborted && !failed && !halted) {
        pump(conversationId);
      } else if (readSlice(conversationId).queuedMessages.length > 0) {
        if (failed || halted === "error") {
          // 失败停链（spec §3）：不自动发下一条（防坏配置把整个队列烧完），队列保留，
          // 头部显式提示「已暂停」+ 一键继续 / 清空 —— 现状是静默卡住，用户只能猜
          writeSlice(conversationId, (s) => ({
            ...s,
            queuePausedReason: "failed",
          }));
        } else if (halted === "aborted") {
          // 别的端 / 别的标签按下停止：等同于本地手动停止，队列必须等用户显式启动
          get().setQueuePaused(true, conversationId);
        }
      }
    }
    // 走到这里 = 这一轮**确实发出去了**（跑完了 / 断了但由 attachRun 接上 / 落成错误）
    return true;
  };

  /**
   * 这一轮收场：复位本地现场、拉服务端权威历史、把队列的下一条顶上来接着跑。
   * `runRound` 与 `attachRun`（含断线重接循环）共用同一套收场语义。
   */
  const settleRound = (
    conversationId: string,
    signal: AbortSignal,
    halted: "error" | "aborted" | null = null,
  ): void => {
    if (readSlice(conversationId).request?.controller.signal !== signal) return;
    writeSlice(conversationId, (s) => ({
      ...s,
      streaming: false,
      // 收场时一定不在回放里了（回放只在 attachRun 的循环内），兜底一并撤掉
      replaying: false,
      request: null,
      pendingConfirms: [],
      followupRequests: {},
      // ⚠️ **这里刻意不清 `pendingSteers`**：收件箱随 run 结束消失，但没被消费的插话不能
      // 跟着一起丢。绝大多数收场（被边界消费 / 收尾兜底）服务端都会广播 `user-injected`，
      // 客户端早已按事件出列；真正会残留的只有两种：**用户点了停止**（服务端 abort 时清箱
      // 丢弃，见 chat-turn 的 abort 监听）与断线丢了事件。这两种情况把条目留在列表里，
      // 用户才能用 ➤ 立刻发送 / ✕ 移除（见 `sendSteer`）；起下一轮时它们会自动转入待发送队列。
      retryNotice: null,
      reconnectNotice: null,
      // 收场：圆环旁的实时速度收掉（真值在消息的 usage.tps 上）
      liveTps: null,
      // 这一轮有着落（收到 end / 服务端已落盘），没有待对账的断线轮次了
      droppedRound: null,
    }));
    markRunning(conversationId, false);
    // 服务端这时已经把整轮落盘了：拉权威历史覆盖本地回放出来的那份。
    // acp 例外：服务端历史恒为空，拉了会把刚回放完的现场擦掉 —— 本地这份就是全部
    const convBackend = get().conversations.find(
      (c) => c.id === conversationId,
    )?.backend;
    if (convBackend !== "acp") void loadMessages(conversationId);
    // 自然收尾（没被中止、没出错）：把队列里的下一条顶上来接着跑；用户点了停止 /
    // 这一轮以 error / aborted 收场则保留队列。
    // 同样不看焦点 —— 后台标签的队列自己跑完（见 settleRound 里的说明）
    if (!signal.aborted && !halted) {
      pump(conversationId);
    } else if (readSlice(conversationId).queuedMessages.length > 0) {
      if (halted === "error") {
        writeSlice(conversationId, (s) => ({
          ...s,
          queuePausedReason: "failed",
        }));
      } else if (halted === "aborted") {
        // 别的端 / 别的标签按下停止：等同于本地手动停止，队列必须等用户显式启动
        get().setQueuePaused(true, conversationId);
      }
    }
  };

  /**
   * 接回一条**正在服务端跑**的对话（刷新 / 断线重连 / 换端后恢复现场）。
   *
   * 与 `runRound` 的区别：这一轮早就跑起来了，这里只订阅（回放 + 直播），**不新开一轮**。
   * 返回 true = 确实接上了一条在跑的对话（调用方据此跳过「没在跑」的后续动作）。
   *
   * @param opts.requestId / opts.assistantId 断线续接（`runRound` 的连接断了之后转交过来）：
   *   直接复用已知的 requestId 与本地占位消息，省掉一次 activeRun 查询、也绝不新建空消息。
   */

  return {
    attachRun,
    handleFrame,
    loadConversation,
    loadMessages,
    loadOlderMessages,
    patchQueue,
    peekActiveRun,
    pump,
    reconcileDroppedRound,
    resyncStartedQueueTurn,
    runRound,
    settleRound,
  };
}

/**
 * append 是「游标之后的权威历史」，不是「本地列表之后的新消息」。
 * 已同步窗口 + 服务端增量先定顺序，再接尚未落盘的本地尾巴；否则漏收的上一轮回复
 * 会被 push 到本轮用户消息后面。用游标尾消息定位边界，不按列表长度或角色猜位置：
 * 重置分页窗口时，合并逻辑可能还保留着窗口之前的本地历史。
 * 统一时间线按真实 id 去重，不套用旧 ACP 回放按角色覆盖前缀的兼容启发式。
 */
function appendHistory(
  local: AgentChatMessage[], additions: AgentChatMessage[],
  window: Pick<ConvSlice, "historyEndId" | "historyTotal" | "historyStart">,
  assistantId?: string, preserveLocal = false,
): AgentChatMessage[] {
  if (!additions.length) return local;
  /**
   * 锚点找不到（本地那份整批换了 id）时**不能**退化成「已同步 0 条」：那会把服务端增量
   * 当成整段历史放在最前面，本地旧历史（含上一条 AI 回复）全被甩到它后面 —— 用户看到的
   * 就是「新消息跑到了上方」。退回「已同步窗口长度」，至少保持本地历史在前、增量接在后面。
   */
  const anchored = window.historyEndId
    ? local.findIndex((message) => message.id === window.historyEndId)
    : -1;
  const syncedCount = anchored >= 0
    ? anchored + 1
    : (window.historyTotal ?? 0) - (window.historyStart ?? 0);
  const history = [...local.slice(0, syncedCount), ...additions];
  const localById = new Map(local.map((message) => [message.id, message]));
  const known = new Set(history.map((message) => message.id));
  return [
    ...history.map((message) =>
      preserveLocal || (assistantId && isSteerAssistant(message, assistantId))
        ? localById.get(message.id) ?? message
        : message,
    ),
    ...local.slice(syncedCount).filter((message) => !known.has(message.id)),
  ];
}
