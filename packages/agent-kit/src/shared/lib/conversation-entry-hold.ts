"use client";

/**
 * 手机版从列表进入会话页时，先让页面滑入、再显示 / 加载消息。
 *
 * 会话标签本身（标题、输入框、壳）按标签指向的会话 id 渲染，可以立即进入；消息列表
 * 若在同一个提交里一起渲染（尤其是已有缓存 slice 的长会话），会把滑入动画的首帧卡住。
 * 进入动画结束后再松开这里的保持，消息区才切到真实 messages（无缓存时再触发装载）。
 *
 * 只有手机壳在「首页 → 会话页」这一下登记；web / desktop 从不设置，hook 恒为 false。
 */
import { useSyncExternalStore } from "react";

let heldConversationId: string | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(): void {
  for (const listener of listeners) listener();
}

/** 进入动画期间先按住这条会话的消息区（其他会话不受影响） */
export function holdConversationViewEntry(conversationId: string | null): void {
  if (heldConversationId === conversationId) return;
  heldConversationId = conversationId;
  emit();
}

/** 松开保持；传 id 时只释放仍属于该会话的那一份，避免旧动画误放新进入的会话 */
export function releaseConversationViewEntry(conversationId?: string): void {
  if (heldConversationId === null) return;
  if (conversationId !== undefined && heldConversationId !== conversationId) return;
  heldConversationId = null;
  emit();
}

export function isConversationViewEntryHeld(conversationId: string | null): boolean {
  return conversationId !== null && heldConversationId === conversationId;
}

export function useConversationViewEntryHeld(conversationId: string | null): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isConversationViewEntryHeld(conversationId),
    () => false,
  );
}
