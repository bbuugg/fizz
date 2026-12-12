/**
 * 对话区：消息流（ai-elements 的 Conversation / Message）+ 输入框（PromptInput）的**装配层**。
 *
 * **结构在 `chat/chat-surface.tsx`**（消息列表 + 输入区 + 落底指示器，与容器工作台共用
 * 同一份）；本文件只剩两件东西：`ChatPanel`（外壳 + `PromptInputProvider`）与
 * `ChatPanelInner`（真正的数据接线、消息级编辑重发与删除）。
 *
 * 原来这个文件里堆了二十来个组件，已按「一块视图一个文件」拆开 —— 改哪块去哪个文件，
 * 别再往回堆：
 * - 空态 / 加载：`NewTaskView`（唯一的初始页）、`MessagesLoadError`；
 * - 输入区接线：`use-main-composer-props`（含两个编辑态类型）；
 * - 待发送附件：`use-attachment-draft`（初始页 `NewTaskView` 也用同一份）；
 * - 编辑条：`EditMessageBar`、`SteerEditBar`；
 * - 待发送队列 / 插话：`QueuedMessages`、`QueuedRow`、`PendingSteers`、`SteerRow`、
 *   `RowIconButton`、`ExpandableRowText`、`queue-list`（两张列表共用的尺寸）；
 * - ACP 档位：`AcpPermissionPill`、`AcpModePill`、`AcpThoughtLevelSelect`；
 * - 上下文圆环：`ContextRing`；用量：`UsageRow`；
 * - 两个受控选择器的会话版薄壳：`WorkspaceSelect`、`McpSelect`；
 * - ACP 判定：`session-backend`；加项目后选中：`select-new-workspace`。
 *
 * 流式期间最后一条 assistant 消息会不断长大：每个 SSE 帧折进 parts，React 重渲染。
 * 跑起来时右下角那颗钮是「停止」（输入框空着才有），一输入字它就换成发送 ——
 * 发送在跑着时一律进待发送队列（本轮结束后由泵自动接着发）；想让某一条**立刻**插进
 * 当前轮，点队列行上的 ➤ 就是插话（到下一个工具步骤边界生效）。
 *
 * 消息条 hover 会出现操作栏（复制 / 编辑并重发 / 删除从这里重新开始），与桌面端 Agent 对齐。
 * 编辑走「把文本灌进底部输入框 + 标记重发起点」，重发时先删掉该条及其后的全部消息再发；
 * 编辑期间有两处标识：输入框卡片内的「编辑消息」条与消息列表里那条消息的描边压暗
 * （见 `EditMessageBar` 与 `MessageList` 的 `editingMessageId`）。
 */
import { MessageSquare, Unplug } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { ChatSurface, CopyOnlyActions } from "@fizz/agent-kit/features/chat/chat-surface";
import { ForkDialog } from "@fizz/agent-kit/features/chat/ForkDialog";
import { MessageActionRow } from "@fizz/agent-kit/features/chat/message-parts";
import { MessageQuoteLayer } from "@fizz/agent-kit/features/chat/quotes";
import { useFileMentions } from "@fizz/agent-kit/features/chat/file-mentions";
import {
  requestOpenWorkspaceFile,
  type WorkspaceFileOpener,
} from "@fizz/agent-kit/features/files/open-file";
import { workspaceRelativePath } from "@fizz/agent-kit/shared/lib/workspace-path";
import { useConfirm } from "@fizz/agent-kit/shared/components/ConfirmProvider";
import {
  PromptInputProvider,
  usePromptInputActions,
} from "@fizz/agent-kit/shared/ai-elements/prompt-input";
import { fileChangesOf } from "@fizz/agent-kit/shared/lib/file-changes";
import { FileChangeSummary } from "@fizz/agent-kit/shared/ai-elements/file-change-summary";
import { fileRefsOfParts } from "@fizz/agent-kit/shared/lib/attachments";
import { textOf } from "@fizz/agent-kit/shared/lib/parts";
import { takePendingDraft } from "@fizz/agent-kit/shared/lib/pending-draft";
import type { ComposerHandle } from "@fizz/agent-kit/features/chat/composer-editor";
import type { QuoteDraft } from "@fizz/contracts/quote-pointer";
import { useConversationPanelContext } from "@fizz/agent-kit/shared/hooks/use-app-context";
import { hasPanelTabStrip } from "@fizz/agent-kit/shared/lib/panel-store";
import { useMobileConversationHeaderSlot } from "@fizz/agent-kit/shared/lib/mobile-conversation-header";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { type AgentChatMessage } from "@fizz/contracts/types";
import { MessagesLoadError } from "@fizz/agent-kit/features/chat/MessagesLoadError";
import { NewTaskView } from "@fizz/agent-kit/features/chat/NewTaskView";
import { UsageRow } from "@fizz/agent-kit/features/chat/UsageRow";
import { activeConversationIsAcp } from "@fizz/agent-kit/features/chat/session-backend";
// 输入区接线；两个编辑态类型由它自己导出，本文件持有对应的 state，形状必须是同一份
import {
  MainChatComposer,
  type MainComposerOptions,
  type EditingMessage,
  type EditingSteer,
} from "@fizz/agent-kit/features/chat/use-main-composer-props";
import { useAttachmentDraft } from "@fizz/agent-kit/features/chat/use-attachment-draft";

// 供侧边栏「编辑并重发」在消息 hover 栏上复用：把消息文本灌进输入框并标记重发起点。
// 通过 usePromptInputActions 在 Provider 内写草稿，不订阅逐字正文。

/**
 * 对话面板：`PromptInputProvider` 必须在最外层 —— 侧栏「编辑并重发」要把文本灌进这里
 * 的草稿，而草稿持有者（`ChatSurface` 的 `composer`）在面板内部。
 */
/**
 * @param panelKey 这个 ChatPanel 所属**标签**的 key（`ConversationTab` 传它自己那颗标签的）。
 * 面板现场按标签存，消息下方的改动卡要把文件开在**这个标签自己的**文件面板上 —— 按
 * 「当前会话」找面板会在多标签 / 分屏下开到别的标签上。
 * @param draftKey 输入草稿的存档键（**按会话**：会话 id，草稿页用常量作用域）。它是地址，
 * 跨刷新要能按同一条会话读回，所以不跟着标签 key 走。
 */
export function ChatPanel({
  app,
  panelKey,
  draftKey,
  composerRef,
}: {
  app: AgentApp;
  panelKey: string;
  draftKey: string;
  composerRef?: RefObject<ComposerHandle | null>;
}) {
  return (
    /*
      `key` 绑到**标签 key**（身份）：同一颗标签永远复用同一个 Provider，输入框里的
      附件 / 引用 / 草稿都不因为标签换指向（草稿 → 会话）而丢。
      `draftKey` 绑到**会话**（地址）：刷新后 Provider 从 localStorage 按会话读回草稿。
    */
    <PromptInputProvider key={panelKey} draftKey={draftKey}>
      <ChatPanelInner app={app} panelKey={panelKey} composerRef={composerRef} />
    </PromptInputProvider>
  );
}

/**
 * 主会话面板：把 `useAgentApp` 的状态接到共用的 `ChatSurface` 上。
 *
 * 骨架（消息列表 / 输入区 / 落底指示器 / 消息目录）在 `chat/chat-surface.tsx`，与容器
 * 工作台同一份；这里只给主会话特有的东西：
 * - 消息流上方的连接中断 sticky 条；会话累计用量已从顶部移除
 * - 一轮结束后的用量统计行（随消息落盘）；
 * - 消息级操作（编辑重发 / 删除）+ 待发送队列 + 工作区 / 模型 / 权限 pill。
 */
function ChatPanelInner({
  app,
  panelKey,
  composerRef: externalComposerRef,
}: {
  app: AgentApp;
  panelKey: string;
  composerRef?: RefObject<ComposerHandle | null>;
}) {
  const t = useT();
  /**
   * 工具条浮在消息面板上方时（PC 多标签端、手机壳都是），消息区要在顶部让出那一截，
   * 否则滚到顶时第一条会被浮层压住。手机壳的标题虽然挪进了顶栏（不占正文），
   * 但工具按钮仍浮在消息面板上，所以这里照样避让。
   */
  const mobileHeaderSlot = useMobileConversationHeaderSlot();
  const floatingHeader = hasPanelTabStrip() || mobileHeaderSlot !== null;
  /** 命令式二次确认（重试消息会不可逆地删历史，见 `onRetry`） */
  const confirm = useConfirm();
  const { messages, streaming, activeWorkspace } = app;
  const textInput = usePromptInputActions();
  /**
   * 正在编辑重发的消息（null = 没在编辑）。编辑条引的是 `text`（原文），重发起点是 `id`。
   * ⚠️ 这个 id 是**某个会话里的消息 id**，所以连会话 id 一起记 —— 它只在那个会话里成立。
   */
  const [editing, setEditing] = useState<EditingMessage | null>(null);
  /**
   * 正在编辑的插话（null = 没在编辑）。与 `editing`（重发）同款：条上引原文，id 认条。
   * 点 ✎ 时这条已经移出收件箱，所以不按收件箱成员校验 —— 只看「换会话」与「本轮还在跑」。
   */
  const [editingSteer, setEditingSteer] = useState<EditingSteer | null>(null);
  /** 「从此签出」弹窗的终点消息：非空 = 弹窗开着（见 renderActions 的 onFork） */
  const [forkTarget, setForkTarget] = useState<string | null>(null);

  /**
   * 面板动作（`openFileTabOf`）：消息下方的改动卡点文件名 → 在**这个标签自己的**右侧
   * 「文件」面板里打开该文件（见 `renderArtifacts`）。
   *
   * ⚠️ 用 `openFileTabOf(panelKey, …)` 而不是按「当前会话」找面板，多标签 / 分屏下会把
   * 文件开到**别的**标签上（那个会话凭空多出一个文件标签，这个标签却什么都没发生）。
   */
  const { openFileTabOf } = useConversationPanelContext();

  /**
   * 工具卡里「点文件名 → 在右侧文件面板里打开」的宿主通道（见 `features/files/open-file.ts`）。
   *
   * 工具卡在消息流深处（`PartView`），既不知道自己在哪个面板、也不知道会话属于哪个工作区，
   * 所以由这里现算好递下去。**工作区按会话自己的 `workspaceId` 取**，不是全局的
   * `activeWorkspaceId` —— 分屏下两个标签可能来自不同工作区，用全局那个会把文件开到
   * 别人的工作区里去。
   *
   * ⚠️ 值必须**引用稳定**：它是 context，一变整列 memo 过的 `PartView` 都会白重渲
   * （流式期间每来一帧一次）。所以工作区那两项走 ref 现读，回调只依赖 `panelKey`。
   */
  const fileTargetRef = useRef({ workspaceId: "", root: "" });
  const conversationWorkspace = app.workspaces.find(
    (w) =>
      w.id ===
      (app.conversations.find((c) => c.id === app.activeConversationId)
        ?.workspaceId ?? app.activeWorkspaceId)
  );
  const fileWorkspaceId = conversationWorkspace?.id ?? "";
  const fileWorkspaceRoot = conversationWorkspace?.path ?? "";
  // 渲染期写 ref 不触发重渲染，也不影响本次渲染（与 `ConversationTab` 里那几处守卫同一做法）
  fileTargetRef.current = { workspaceId: fileWorkspaceId, root: fileWorkspaceRoot };

  const openWorkspaceFile = useCallback(
    (path: string) => {
      const { workspaceId, root } = fileTargetRef.current;
      const rel = workspaceRelativePath(path, root);
      if (!workspaceId || !rel) return;
      openFileTabOf(panelKey, rel);
    },
    [panelKey, openFileTabOf]
  );

  /**
   * 没有工作区目录（「任务」这类虚拟工作区）时给 `null`：文件面板压根挂不出来，
   * 让工具卡把路径做成可点等于「点了没反应」，不如保持普通文字。
   */
  const workspaceFileOpener = useMemo<WorkspaceFileOpener | null>(
    () =>
      fileWorkspaceId && fileWorkspaceRoot
        ? { root: fileWorkspaceRoot, open: openWorkspaceFile }
        : null,
    [fileWorkspaceId, fileWorkspaceRoot, openWorkspaceFile]
  );

  /**
   * 待发送附件：整套状态与上传逻辑由 `useAttachmentDraft` 持有 —— 初始页
   * （`NewTaskView`）用的是同一份，否则「新建会话时没有回形针」那种分叉会再犯。
   */
  const {
    attachments,
    onPickFiles,
    removeAttachment,
    cancelUpload,
    restoreAttachments,
    collectSendFiles,
    hasUploadingAttachment,
    clearAttachments,
  } = useAttachmentDraft(app);
  // ---------- 引用（划选消息里的文字）----------
  const activeIsAcp = activeConversationIsAcp(app);
  // 引用浮层的栏根节点：分屏下两栏各挂一套浮层，必须按它区分「选区落在谁家」
  const panelRootRef = useRef<HTMLDivElement>(null);

  // 队列「编辑」把消息写回输入框后，聚焦到输入框让用户接着改
  const ownComposerRef = useRef<ComposerHandle | null>(null);
  const composerRef = externalComposerRef ?? ownComposerRef;

  /**
   * 划选消息 → 点「引用」：把那段**插到光标处**（编辑器里的引用节点）。
   *
   * 插入位置只有编辑器知道（正文里有点名 / 引用节点，字符串下标对不上文档位置），所以这件事
   * 交给输入框自己的手柄，这里只说「引用这段」。`quote` 里除了原文还带着出处，点它能跳回去。
   */
  const insertQuote = (quote: QuoteDraft): void => {
    composerRef.current?.insertQuote(quote);
  };

  // ---------- `@` 点名文件 ----------
  /**
   * 输入框里敲 `@` 搜工作区文件 → 选中后**原地写进正文**（`@相对路径`，与别的字同一行）。
   *
   * 这里只提供两个稳定回调，不持有任何点名状态：正文本身就是真源，发送 / 队列 / 插话 /
   * 编辑重发全都原样带着它。
   *
   * 工作区按**这条会话自己的** `workspaceId` 取（`fileWorkspaceId`，分屏下两栏可能是两个
   * 项目）：搜得对项目，消息里点 chip 也落进这个标签的文件面板。
   */
  const fileMentions = useFileMentions({
    app,
    workspaceId: fileWorkspaceId,
    panelKey,
  });

  /**
   * 助手调 `create_conversation` 建好会话后带来的提示词 → 灌进这个会话的输入框。
   *
   * 放在 effect 里而不是派发那一刻：app-shell 是先导航、这边后挂上（见 lib/pending-draft.ts），
   * 单槽里存着不会漏。`takePendingDraft` 只在 id 命中时取走，所以打开别的会话不受影响。
   *
   * ⚠️ 是**替换**草稿不是追加：草稿是全局的、刻意跨会话保留（见下面「编辑态失效」的说明），
   * 这里是例外 —— 用户刚让助手建了个会话，输入框里那半句多半是上一个会话的残留，
   * 替他清掉比留着更糟。「只预填、不自动发」，发送与否交给用户。
   *
   * `setInput` 特意挪进 rAF 回调、不在 effect 体里同步调：同步 setState 会白白多跑一轮
   * 渲染（react-hooks/set-state-in-effect）。本来就要等一帧让 ChatSurface 把文本渲染进
   * textarea 才能聚焦，正好合成一步 —— 焦点早了就落空。
   */
  useEffect(() => {
    const prompt = takePendingDraft(app.activeConversationId);
    if (!prompt) return;
    requestAnimationFrame(() => {
      textInput.setInput(prompt);
      composerRef.current?.focus();
    });
    // textInput 只含稳定动作，逐字输入不会触发这段回填或重渲消息面板。
  }, [app.activeConversationId, textInput, composerRef]);

  /**
   * 编辑态失效的两种情况，都在渲染期直接判掉（React 的「渲染时调整 state」写法：
   * 不把过期状态提交出去，也省掉 effect + setState 的下一轮渲染）：
   *
   * 1. 会话变了：重发起点属于原会话，带到新会话上就是往新会话里发消息、同时把旧会话
   *    从那条起的历史删掉。草稿（`textInput`）是全局的、刻意不动 —— 用户可能自己
   *    敲了半句还没发，替他清掉比留着更糟（标识没了而已，文本还在）；
   * 2. 被编辑的那条不在消息列表里了（历史重拉 / 删过它）：别让重发起点变成野 id
   *    （拿它去 `deleteMessagesFrom` 只会白失败一次）。
   *    ⚠️ 装载窗口里 `messages` 是空的 —— 那不是「消息没了」，所以要等装载完再判。
   */
  if (
    editing &&
    (editing.conversationId !== app.activeConversationId ||
      (!app.messagesLoading && !messages.some((m) => m.id === editing.id)))
  ) {
    setEditing(null);
  }
  // 插话编辑态失效：换会话（id 只在那个收件箱里有意义）/ 本轮跑完了（收件箱语义
  // 已消失 —— 编辑条若还挂着「重新插回当前轮」就是撒谎）。文本留在草稿里不丢。
  if (
    editingSteer &&
    (editingSteer.conversationId !== app.activeConversationId || !streaming)
  ) {
    setEditingSteer(null);
  }

  /** 退出编辑态：清标记 + 清掉输入框里那份草稿 + 清附件（附件正是从这条消息回显来的） */
  const cancelEdit = (): void => {
    setEditing(null);
    textInput.clear();
    clearAttachments();
    composerRef.current?.focus();
  };

  /** 退出插话编辑态：同上 —— 草稿就是这条插话灌进来的，清掉 */
  const cancelEditSteer = (): void => {
    setEditingSteer(null);
    textInput.clear();
    composerRef.current?.focus();
  };

  /**
   * 点「插入中」列表的 ✎：与队列编辑同款三步 —— 写回输入框、移出收件箱（agent
   * 从此看不到它，防编辑期间被边界消费掉）、记编辑态（发送时走 steer 重新插回）。
   * 同时摘掉重发编辑态：一次只编辑一个东西，发送路由才不会打架。
   *
   * 附件与队列编辑同款回显：从这条插话的 file parts 还原（`restoreAttachments` 是
   * 整份替换，所以「这条没附件」会顺手清掉输入框里现有的附件 —— 与「编辑」语义一致）。
   */
  const startEditSteer = (item: AgentChatMessage): void => {
    const t = textOf(item);
    setEditing(null);
    setEditingSteer({
      id: item.id,
      text: t,
      conversationId: app.activeConversationId,
    });
    void app.removeSteer(item.id);
    textInput.setInput(t);
    restoreAttachments(fileRefsOfParts(item.parts), `steer-${item.id}`);
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  /**
   * 草稿区里那些**一次性资源**（附件 + 引用）的清理。
   *
   * 只在「这一轮确实要发」时才调（作为 store 的 `onStarted` 回调），**不在提交那一刻**：
   * 提交时就清等于赌这一轮一定发得出去 —— 被本地守卫拦下（没选模型 / 配置被删 / 连不上
   * 服务端）时，用户会发现自己不光消息没发出去，连刚拖进来的附件也没了。
   */
  const clearDraftArea = (): void => {
    clearAttachments();
  };

  /** 输入区接线：发送走重发分支（有编辑起点）/ 插话分支（在编辑插话）还是普通发送 */
  const composerOptions: MainComposerOptions = {
    panelKey,
    composerRef,
    editing,
    onCancelEdit: cancelEdit,
    editingSteer,
    onCancelEditSteer: cancelEditSteer,
    onEditSteer: startEditSteer,
    attachments,
    onPickFiles,
    onAttachFiles: onPickFiles,
    onRemoveAttachment: removeAttachment,
    onCancelUpload: cancelUpload,
    onRestoreQueueFiles: (files, seed) => restoreAttachments(files, seed),
    // `@` 点名：搜索入口 + 点开已选好的点名（选中后由输入框原地写进正文，调用方不再持有状态）
    onSearchFiles: fileMentions.search,
    onOpenMention: fileMentions.open,
    onSubmit: (text, onStarted) => {
      const target = editing;
      const steerTarget = editingSteer;
      const files = collectSendFiles();
      // 任一附件还在上传 → 不发（sendDisabled 已拦住按钮与 Enter，这里是兜底）
      if (hasUploadingAttachment) return false;
      // 引用 / `@` 点名都**已经是正文里的一段文字**（见 lib/quotes.ts / lib/file-mentions.ts），
      // 这里直接把 `text` 发出去，不用再拼一遍 —— 用户看到的就是发出去的。
      const body = text;
      // 先摘掉编辑态再发：发出去的就是「编辑后的新消息」，输入框里不该还挂着编辑条。
      // 被拦下时再放回去（见下面两处的 `started`）—— 那两条消息**没被删**，用户还停
      // 在「编辑它」的语境里，编辑条与高亮就该原样在。
      setEditing(null);
      setEditingSteer(null);
      // 三条出口都把 `onStarted` 透传下去：输入框与草稿区都只在「确认开跑」后清，
      // 被拦下 / 建会话失败时用户写的内容原样还在（见 useMainComposerProps）
      if (target) {
        // 编辑并重发：先删掉该条及其后的全部消息再发（见 ChatPanel 文件头）
        const started = app.resendMessage(target.id, body, files, () => {
          onStarted();
          clearDraftArea();
        });
        // 拦下（没选模型 / 配置被删）：历史没删、消息还在，编辑态一并还回去。
        // 只在这个分支挂 `.then` —— 正常路径上编辑条已经在上面的 setEditing(null)
        // 摘掉了，不能等到 `onStarted` 才摘
        void started
          .then((ok) => {
            if (!ok) setEditing(target);
          })
          .catch(() => {});
        return started;
      }
      if (steerTarget) {
        // 编辑插话：重新走 steer（本轮还在跑 → 插回收件箱；刚好跑完 →
        // steer 自身回落普通发送，消息不离客户端）。附件一起递回 —— 不回传
        // 就会在这条路径上把图丢掉（编辑前明明回显在输入框里）
        const started = app.steer(body, files, () => {
          onStarted();
          clearDraftArea();
        });
        // 同上：拦下时把「正在编辑这条插话」还回去（它进编辑态时已从收件箱摘掉，
        // 这时还没插回去，所以留着编辑条才是诚实的）
        void started
          .then((ok) => {
            if (!ok) setEditingSteer(steerTarget);
          })
          .catch(() => {});
        return started;
      }
      return app.send(body, files, () => {
        onStarted();
        clearDraftArea();
      });
    },
    /**
     * 「放入队列」：只入队，不触发这一轮（空闲时也照入 —— 用户要先攒几条、调好顺序再发）。
     *
     * 编辑态 / 斜杠命令已经由 `enqueueDisabled` 挡在菜单项上，这里不再分支；
     * 附件与引用照旧随这条走（附件进 `files`，引用拼进正文），与本轮在跑时
     * `send` 的入队路径完全一致。
     *
     * 入队是本地同步动作，没有「开跑」这一步 —— 立刻回调 `onStarted` 清输入框。
     */
    onEnqueue: (text, onStarted) => {
      const files = collectSendFiles();
      if (hasUploadingAttachment) return;
      app.enqueueMessage(text, files);
      onStarted();
      clearDraftArea();
    },
  };

  // 初始页：没打开任何会话时（点「新建会话」/ 首次进入），中央输入框 + 下方选工作空间。
  //
  // **一个项目都没有也走这里**（与 web / 桌面一致）。以前的「还没有项目」引导页已删：
  // 它把「先建项目才能聊」当成前提，而输入框下面那颗工作区选择本来就能添加项目 /
  // 不绑项目直接聊 —— 多出去一屏拦一道，手机上是白占一屏。
  // 也正因为不再有那道 gate，「项目清单还没拉回来」不会被误判成「没有项目」，
  // 骨架屏（`NewTaskSkeleton`）随之没用，一并删了。
  if (!app.activeConversationId) return <NewTaskView app={app} panelKey={panelKey} composerRef={composerRef} />;

  return (
    <>
      <ChatSurface
        rootRef={panelRootRef}
        // 顶栏工具条浮在对话列上方时，「在会话中查找」要落在它下面 —— 否则正好
        // 盖住终端 / 快捷功能那排按钮（见 `ChatFind` 的 `belowHeader`）。
        findBelowHeader={floatingHeader}
        list={{
          /*
           * 工具条**浮在**消息面板上方、不占高度（多标签端与手机壳的 `ViewHeader` 都是
           * `absolute top-0`）：消息流要在顶部让出那一截，否则滚到顶时第一条会被浮层
           * 压住。单标签但**不在手机壳里**（扩展侧栏）没有浮层，传 `undefined` 退回默认值。
           * 这串类名是**抄的默认值**（只改 `py-1` 为 `pt-14 pb-1`），改默认值记得同步。
           */
          contentClassName: floatingHeader
            ? "mx-auto w-full px-2 pt-14 pb-1 sm:px-6 max-w-3xl"
            : undefined,
          messages,
          // 消息区上拉刷新（`onRefresh` → `reloadConversation`）要知道重拉哪一条 ——
          // 多标签下同时挂着好几条会话，不能读「当前会话」
          ...(app.activeConversationId ? { conversationId: app.activeConversationId } : {}),
          streaming,
          // 断线重连的回放窗口：滚动跟随降级成瞬时贴底（否则内容先塌后长时会被
          // 弹簧带着从顶部一路滚下来，观感是「列表像在重新加载」）
          replaying: app.replaying,
          // 模型请求正在重试：在「正在思考…」的位置显示单条「第 N 次重试」
          retryNotice: app.retryNotice,
          // 连接断了但服务端那轮还在跑：在「正在思考…」的位置显示「连接中断，正在重连」
          reconnectNotice: app.reconnectNotice,
          // 待审批的工具卡 / 分组抬头据此显示「等待审批」（工具还没开始执行）
          pendingConfirms: app.pendingConfirms,
          // resetKey：切换会话 / 消息装载完成 / **自己发出新消息**时立刻落底
          // （滚动容器内部同步赋值，无动画）
          resetKey: `${app.activeConversationId ?? ""}#${app.scrollResetSeq}`,
          // 正在编辑重发的那条消息（描边压暗）——与输入框卡片内的编辑条是一对
          editingMessageId: editing?.id ?? null,
          /**
           * 「继续」：撞上步数上限的那条消息底部那颗按钮。
           *
           * 发一条**真实的用户消息**而不是内部续跑：用户要能在历史里看见「这里是我让它
           * 继续的」。文案把「为什么停」写进去 —— 模型看不到界面上那行提示，这句话是它
           * 唯一的交接说明。
           */
          onContinueMessage: () =>
            void app.send(
              "继续（上一轮达到工具步数上限被停下，请接着未完成的部分继续，不要重复已完成的工作）"
            ),
          // 正在删消息：消息区压暗 + 不收点击 + 顶部「正在删除…」（删除完成后要整体
          // 回拉历史，中途再点别的消息只会让两边互相盖）
          deleting: app.messagesDeleting,
          // 重连提示走消息区浮层，不再用 sticky 条占据消息流；只有提示本身接收点击。
          overlay: app.reconnectNotice ? (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-background/95 px-3 py-1.5 text-xs text-muted-foreground shadow-sm"
            >
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <Unplug className="size-3.5" />
                {t("连接中断")}
              </span>
              <span>
                {t("正在自动重连（第 {attempt} 次）· 服务端这一轮还在跑，接上就接着出", {
                  attempt: app.reconnectNotice.attempt,
                })}
              </span>
              <button
                type="button"
                onClick={() =>
                  void app.reconnectRun(app.activeConversationId ?? "")
                }
                className="ml-auto rounded border px-1.5 py-0.5 text-xs text-foreground transition-colors hover:bg-foreground/10"
              >
                {t("立即重连")}
              </button>
            </div>
          ) : undefined,
          // 会话历史加载失败：错误态 + 重试（替代原本静默吞掉的空视图）
          error:
            app.messagesError &&
            !app.messagesLoading &&
            messages.length === 0 ? (
              <MessagesLoadError
                error={app.messagesError}
                onRetry={app.retryLoadMessages}
              />
            ) : undefined,
          loading: app.messagesLoading,
          // 新建 ACP 会话首条消息期间，发送链会自行探测 / 恢复 session；禁止空列表兜底
          // 再并发重载一遍，否则 loading / transcript / scrollResetSeq 会互相覆盖。
          preparingSend: app.preparingSend,
          emptyState: (
            <div className="flex flex-col items-center gap-2 text-center">
              <MessageSquare className="size-8 opacity-40" />
              <div className="text-sm font-medium">
                {activeWorkspace
                  ? t("在「{name}」里说点什么", { name: activeWorkspace.name })
                  : t("先添加一个工作区")}
              </div>
              <div className="text-xs text-muted-foreground">
                {activeWorkspace
                  ? t("命令与读写限定在该目录内")
                  : t("只有登记过的目录能被读写")}
              </div>
            </div>
          ),
          followup: {
            requests: app.followupRequests,
            onResolve: (toolCallId, answer) => {
              void app.resolveFollowup(toolCallId, answer);
            },
            /**
             * 补答：那一轮已经结束（应用退出 / 停止 / 进程崩了），提问卡上的答案回填不到
             * 工具里 —— 当一条普通用户消息发出去（文本由 `formatFollowupAnswer` 拼好，
             * 带着题目，模型才知道在回答什么）。会话正在跑时 `send` 会入队，不会插队。
             */
            onResume: (text) => {
              void app.send(text);
            },
          },
          /**
           * 消息下方的**本轮改动汇总**：本轮 `write` / `edit` 改了哪些文件、各增删多少行
           * （识别见 `shared/lib/file-changes.ts`）。
           *
           * 点文件名 → 在右侧「文件」面板打开这份文件（源码进编辑态），文档预览在文件
           * 面板内切换。同一路径只留一颗标签（复用由 `openFileTabOf` 负责）。
           *
           * 为什么挂在消息下方而不是正文里：正文是模型说的话，工具卡是过程
           * （一轮结束还会被折叠）——「这一轮动了什么」需要一个稳定的位置。
           *
           * 没有工作区目录（`fileWorkspaceId` 为空）时不传 `onOpen`：卡片里的文件名
           * 保持普通文字，避免「点了没反应」。
           */
          renderArtifacts: (message) => {
            const changes = fileChangesOf(message);
            if (changes.length === 0) return null;
            return (
              <FileChangeSummary
                changes={changes}
                workspaceRoot={fileWorkspaceRoot}
                onOpen={
                  fileWorkspaceId
                    ? (change) => {
                        /*
                         * 与工具卡同一条归一化：卡片可能给绝对路径，文件面板要的是工作区相对
                         * 路径。落不到工作区里（卡片已标「项目外」、也不可点）时兜一次。
                         *
                         * 工作区按**这个会话**取（`fileWorkspaceId` / `fileWorkspaceRoot`），
                         * 不是全局 `activeWorkspaceId`：分屏下点非焦点标签时，两者可能不是
                         * 同一个工作区，文件会开到别人的面板里去。
                         */
                        const rel = workspaceRelativePath(change.path, fileWorkspaceRoot);
                        if (!rel) return;
                        openFileTabOf(panelKey, rel, {
                          viewMode: "edit",
                        });
                      }
                    : undefined
                }
              />
            );
          },
          /*
           * 「本轮用量」不再走 `renderFooter`（那一行比正文还宽、把消息列表压得很碎）。
           * 用户要求把它改成**与复制同一形态的一颗图标**、并排在同一行里 ——
           * 现在由 `renderActions` 通过 `usageSlot` 塞进操作行（见下面两处）。
           * `renderFooter` 就此不用了。
           */
          renderActions: ({ message, index, total, onBackToPreviousUser }) => {
            /*
             * 「本轮用量」那颗图标：所有**助手**消息都给（有真值 `usage`，或有客户端
             * 估算的 `estimatedUsage`）。内置 agent 每轮 finish 一定带 usage；ACP 没有
             * （agent 协议里没有用量层），轮末把实时估算收成一份「估算用量」挂上，
             * 卡片里会明确标成 ≈。
             * 用 `message.usage` 而不是「是不是末条」：历史里每一轮都有账目，
             * 翻上去看某一轮花了多少也是常见用法。
             */
            const usageSlot =
              message.role === "assistant" &&
              (message.usage || message.estimatedUsage) ? (
                <UsageRow
                  usage={message.usage}
                  estimated={message.estimatedUsage}
                  durationMs={message.durationMs}
                />
              ) : undefined;
            // ACP 保留只读历史操作；签出与内置会话共用同一入口和独立上下文语义。
            if (activeIsAcp) {
              return (
                <CopyOnlyActions
                  message={message}
                  index={index}
                  total={total}
                  usageSlot={usageSlot}
                  onBackToPreviousUser={onBackToPreviousUser}
                  onFork={
                    streaming ? undefined : () => setForkTarget(message.id)
                  }
                />
              );
            }
            // 正在编辑重发的那条不挂 —— 编辑标识在「输入框上的编辑条 + 这条消息的描边」上，
            // 操作行再杵着只会诱导用户对着要重发的内容点删除（「流式末条不挂」由 MessageList 统一挡掉）
            if (message.id === editing?.id) return null;
            return (
              <MessageActionRow
                message={message}
                deleteCount={total - index}
                usageSlot={usageSlot}
                onBackToPreviousUser={onBackToPreviousUser}
                onRetry={
                  /*
                   * 「不改就重发」：与编辑重发同一条路（先删本条及其后的历史，再按原样发一轮），
                   * 只是不用把文本灌进输入框、也不用用户再按一次回车。
                   *
                   * 会话在跑 / 正在删历史时不给按钮：那两种状态下 `resendMessage` 会静默返回
                   * false（`deleteMessagesFrom` 有守卫），点了等于没反应 —— 不如先不摆出来。
                   * 其余失败（没选模型 / 目标被删）仍可能发生，用 toast 给个响：这条路径没有
                   * 编辑条那种「把状态还回去」的可见载体。
                   *
                   * 点了先**二次确认**再动手：这条路径会不可逆地删掉本条及其后的全部历史，
                   * 而按钮就挤在 hover 操作行里、紧挨着只读的复制 —— 误点一下就是整段对话没了，
                   * 还会连带重新跑一轮（费 token）。与队列删除同一形态：`useConfirm` 弹 AlertDialog，
                   * 描述里带上原文摘要，让人看清删的是哪条。
                   */
                  streaming || app.messagesDeleting
                    ? undefined
                    : () => {
                        const text = textOf(message);
                        const files = fileRefsOfParts(message.parts);
                        // 空文本且无附件：没有什么可重试的（与 onEdit 的判据同一套）
                        if (!text && files.length === 0) return;
                        void (async () => {
                          const ok = await confirm({
                            title: t("重试这条消息？"),
                            description: (
                              <span className="block space-y-1">
                                <span className="block whitespace-pre-wrap break-words line-clamp-6">
                                  {text || t("（仅附件）")}
                                </span>
                                <span className="block">
                                  {t(
                                    "将删除这条及其后的全部消息，再按原文重新发送（不可撤销）。",
                                  )}
                                </span>
                              </span>
                            ),
                            confirmLabel: t("重试"),
                            destructive: true,
                          });
                          if (!ok) return;
                          void app
                            .resendMessage(
                              message.id,
                              text,
                              files.length ? files : undefined,
                            )
                            .then((sent) => {
                              if (!sent) {
                                toast.error(
                                  t("没能重试：检查模型与会话状态后再试"),
                                );
                              }
                            })
                            .catch(() => {});
                        })();
                      }
                }
                onEdit={() => {
                  const t = textOf(message);
                  const fileParts = message.parts.filter(
                    (p) => p.type === "file",
                  );
                  // 空文本但带附件的历史消息也能编辑（附件回显就是编辑的起点之一）
                  if (!t && fileParts.length === 0) return;
                  // 灌原文 + 记住起点；聚焦到输入框让用户接着改。
                  // 同时摘掉插话编辑态：一次只编辑一个东西
                  setEditingSteer(null);
                  textInput.setInput(t);
                  // 附件回显：编辑带附件的消息时，附件回到输入框附件区（用户明确要求）
                  restoreAttachments(
                    fileParts.map((f) => ({
                      name: f.name,
                      mediaType: f.mediaType,
                      url: f.url,
                    })),
                    `edit-${message.id}`,
                  );
                  setEditing({
                    id: message.id,
                    text: t,
                    conversationId: app.activeConversationId,
                  });
                  requestAnimationFrame(() => composerRef.current?.focus());
                }}
                onDelete={(mode) => {
                  void (mode === "single"
                    ? app.deleteMessage(message.id)
                    : app.deleteMessagesFrom(message.id));
                }}
                onFork={() => setForkTarget(message.id)}
              />
            );
          },
          // 消息目录：用户消息各占一段，悬停预览、点击跳转
          outline: true,
        }}
        composer={(render) => (
          <MainChatComposer app={app} options={composerOptions} render={render} />
        )}
        /* 工具卡里的文件名点开 → 右侧「文件」面板（见上面 workspaceFileOpener） */
        fileOpener={workspaceFileOpener}
        /* 输入框上方「后台任务」入口要按会话拉在跑的命令（子智能体入口不走它） */
        app={app}
      />
      {/* 消息区划选 → 浮出「引用」按钮。浮层自挂 body（fixed），放在渲染树哪一层都行；
          `scopeRef` 让它只认**本栏**消息（分屏时两栏都监听同一个全局选区） */}
      <MessageQuoteLayer
        scopeRef={panelRootRef}
        onQuote={insertQuote}
      />
      <ForkDialog
        app={app}
        messageId={forkTarget}
        open={forkTarget !== null}
        onOpenChange={(o) => {
          if (!o) setForkTarget(null);
        }}
      />
    </>
  );
}
