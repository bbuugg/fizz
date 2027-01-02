/**
 * 输入框的**待发送附件**（图片 / 文档）：占位（本地预览 + 进度）→ 上传完成（服务端 url）。
 *
 * 为什么抽成 hook：**初始页也要能带附件**。`NewTaskView`（还没有会话，发送即建会话）与
 * `ChatPanelInner`（已有会话）是两个组件，但「回形针 / 粘贴 / 拖拽 → 上传 → 发送时带上」
 * 这一整套完全一样。各写一份的结果是行为悄悄分叉 —— 用户报过：新建会话时左侧根本没有
 * 回形针，发出第一条消息之后才出现（那时才切到 ChatPanel）。
 *
 * 状态**不落库**（与 ainav 一致）：换会话 / 组件卸载即清空，异步回调（进度 / 完成）
 * 读 ref 镜像，不吃闭包旧值。编辑回显 / 队列回显也是往这里灌（uploaded: true 的服务端引用）。
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  nextAttachmentId,
  readImagePreview,
  sendableAttachments,
  shouldStartAttachmentUpload,
  splitUploadable,
  type ChatAttachment,
} from "@fizz/agent-kit/shared/lib/attachments";
import { attachmentsSupported } from "@fizz/agent-kit/features/chat/session-backend";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { normalizeUploadMediaType } from "@fizz/workspace/upload"
import type { UploadFileRef } from "@fizz/workspace/message-types";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";

export interface AttachmentDraft {
  /** 预览行要渲染的待发送附件 */
  attachments: ChatAttachment[];
  /**
   * 上传入口选中文件。三个入口共用这一条链路：回形针选文件（`FileList`）、
   * 粘贴截图、拖拽文件（`File[]`）。
   */
  onPickFiles: (picked: FileList | File[]) => void;
  removeAttachment: (id: string) => void;
  /**
   * 上传中取消一条：**只中断网络，不删条目**。
   *
   * 为什么要分开：瓦片的取消 / 移除是「颗粒散开」动画收场，动画结束才删条目；这里
   * 同步删会让 React 立刻卸载瓦片，一帧动画都看不到。真正删除仍由 `removeAttachment`。
   */
  cancelUpload: (id: string) => void;
  /** 从消息 / 队列条目还原附件回显（整份替换，见实现处的注释） */
  restoreAttachments: (files: UploadFileRef[], seed: string) => void;
  /** 发送时提交的附件：剥掉未完成 / 失败的（三处出口共用一份，见 lib/attachments） */
  collectSendFiles: () => UploadFileRef[];
  /** 还有附件在上传中 —— 发送前要拦一下（按钮与 Enter 已拦，这里是兜底） */
  hasUploadingAttachment: boolean;
  /** 清空草稿区（发送确认开跑 / 退出编辑态时清） */
  clearAttachments: () => void;
}

const EMPTY_ATTACHMENTS: ChatAttachment[] = [];

export function useAttachmentDraft(app: AgentApp): AttachmentDraft {
  const t = useT();
  const [attachments, setAttachments] = useState<ChatAttachment[]>(EMPTY_ATTACHMENTS);
  const attachmentsRef = useRef<ChatAttachment[]>(EMPTY_ATTACHMENTS);
  const setBothAttachments = (next: ChatAttachment[]): void => {
    attachmentsRef.current = next;
    setAttachments(next);
  };
  /** 就地更新一条附件（进度 / 完成 / 失败） */
  const updateAttachment = (
    id: string,
    patch: Partial<ChatAttachment>,
  ): void => {
    setBothAttachments(
      attachmentsRef.current.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    );
  };
  const clearAttachments = (): void => {
    abortAllUploads();
    setBothAttachments(EMPTY_ATTACHMENTS);
  };

  /**
   * 每条在途上传一个 AbortController。
   *
   * 取消 / 移除 / 换会话 / 卸载都要能收掉请求：web 端 abort XHR；desktop 用请求 ID
   * 通过 IPC 发显式取消。回调仍检查 `aborted`，防止取消与响应同时到达时写回旧草稿。
   */
  const uploadAbortsRef = useRef(new Map<string, AbortController>());
  const cancelUpload = (id: string): void => {
    const controller = uploadAbortsRef.current.get(id);
    if (!controller) return;
    uploadAbortsRef.current.delete(id);
    controller.abort();
  };
  const abortAllUploads = (): void => {
    for (const controller of uploadAbortsRef.current.values()) controller.abort();
    uploadAbortsRef.current.clear();
  };

  // 换会话清空：附件是「本会话没发出的草稿」，带到别的会话发出去只会发错地方。
  // 在途上传一并断掉，否则晚到的进度 / 完成回调会往新会话的空列表里补条目。
  const draftConversationId = app.activeConversationId;
  // 这里是本输入框的归属，不是全局焦点。异步预览完成时现读，不能让其它标签抢走附件。
  const draftConversationIdRef = useRef(draftConversationId);
  draftConversationIdRef.current = draftConversationId;
  useEffect(() => {
    abortAllUploads();
    setBothAttachments(EMPTY_ATTACHMENTS);
  }, [draftConversationId]);
  // 卸载（关闭标签 / 关面板）同样收掉在途请求；仅切换活动标签不卸载、不取消。
  useEffect(() => () => abortAllUploads(), []);

  const onPickFiles = (picked: FileList | File[]): void => {
    /**
     * ACP agent 明确声明不收图（`promptCapabilities.image === false`）→ 当场拒。
     * 放它到协议层只会收到一句 JSON-RPC invalid params，用户根本看不出是自己带了图。
     * 未探测（`undefined`）与内置会话都放行 —— 前端不替服务端判模型能力。
     */
    const { ok, rejected } = splitUploadable(picked);
    for (const r of rejected) toast.warning(`${r.name}：${t(r.reason)}`);
    const imagesSupported = attachmentsSupported(app);
    if (!imagesSupported && ok.some((file) => normalizeUploadMediaType(file.name, file.type)?.startsWith('image/'))) {
      toast.error(
        t("当前 Agent 不支持图片输入，请改用文字描述，或把文件放进工作区"),
      );
    }
    const okFiles = imagesSupported ? ok : ok.filter((file) => !normalizeUploadMediaType(file.name, file.type)?.startsWith('image/'));
    if (okFiles.length === 0) return;
    const api = app.api;
    if (!api) {
      toast.error(t("未连接服务端，无法上传附件"));
      return;
    }
    // 预览是异步的：只检查本输入框是否真的换了会话，切换全局焦点不影响本标签的上传。
    const pickedIn = app.activeConversationId;
    for (const file of okFiles) {
      const id = nextAttachmentId();
      const placeholder: ChatAttachment = {
        id,
        name: file.name,
        mediaType: normalizeUploadMediaType(file.name, file.type)!,
        size: file.size,
        url: "",
        uploaded: false,
        progress: 0,
      };
      // 图片先出本地预览（失败不致命——占位卡退回图标形态），随后立刻开传
      const withPreview: Promise<ChatAttachment> = placeholder.mediaType.startsWith(
        "image/",
      )
        ? readImagePreview(file)
            .then((previewUrl) => ({ ...placeholder, previewUrl }))
            .catch(() => placeholder)
        : Promise.resolve(placeholder);
      // 先登记 controller，再等 FileReader：卸载 / 换会话发生在预览读取期间时，
      // cleanup 也能取消这条尚未发起网络请求的上传。
      const controller = new AbortController();
      uploadAbortsRef.current.set(id, controller);
      void withPreview.then((att) => {
        // 本输入框已换会话 / 已清空或卸载：占位不能追加进新草稿。
        if (!shouldStartAttachmentUpload(
          controller.signal,
          pickedIn,
          draftConversationIdRef.current
        )) {
          uploadAbortsRef.current.delete(id);
          return;
        }
        attachmentsRef.current = [...attachmentsRef.current, att];
        setAttachments(attachmentsRef.current);
        void api
          .uploadFile(file, {
            signal: controller.signal,
            onProgress: (percent) => {
              // 已取消（瓦片正在散开）：不再更新进度，等条目随动画删掉
              if (controller.signal.aborted) return;
              updateAttachment(id, { progress: percent });
            },
          })
          .then((result) => {
            uploadAbortsRef.current.delete(id);
            if (controller.signal.aborted) return;
            updateAttachment(id, {
              url: result.url,
              mediaType: result.mediaType,
              uploaded: true,
              progress: 100,
            });
            for (const warning of result.warnings ?? []) toast.warning(`${file.name}：${t(warning)}`);
          })
          .catch((err: unknown) => {
            uploadAbortsRef.current.delete(id);
            // 主动取消不是失败：不置错误态（条目马上就会被动画删掉）
            if (controller.signal.aborted) return;
            const message = err instanceof Error ? err.message : t("上传失败");
            updateAttachment(id, { error: message });
            toast.error(`${file.name}：${message}`);
          });
      });
    }
  };
  const collectSendFiles = (): UploadFileRef[] =>
    sendableAttachments(attachments);
  const hasUploadingAttachment = attachments.some(
    (a) => !a.uploaded && !a.error,
  );
  /**
   * 从消息 / 队列条目还原附件回显（uploaded: true 的服务端引用，图片预览走服务端 url）。
   *
   * 是**整份替换**：所以「这条消息没有附件」会顺手清掉输入框里现有的附件 ——
   * 与「编辑并重发」的语义一致（编辑的就是它，不该夹带上一次的残留）。
   */
  const restoreAttachments = (files: UploadFileRef[], seed: string): void => {
    // 整份替换：先把在途上传收掉，否则晚到的进度会给已不存在的条目打补丁
    abortAllUploads();
    setBothAttachments(
      files.map((f, i) => ({
        id: `${seed}-${i}`,
        name: f.name,
        mediaType: f.mediaType,
        url: f.url,
        uploaded: true,
        progress: 100,
      })),
    );
  };
  const removeAttachment = (id: string): void => {
    // 还在传就一起收掉（走移除而不是取消的条目同样不该留一条在途 XHR）
    cancelUpload(id);
    setBothAttachments(attachmentsRef.current.filter((a) => a.id !== id));
  };

  return {
    attachments,
    onPickFiles,
    removeAttachment,
    cancelUpload,
    restoreAttachments,
    collectSendFiles,
    hasUploadingAttachment,
    clearAttachments,
  };
}
