"use client";

/**
 * 手机壳的「会话标题槽位」：手机顶栏菜单按钮右边那段，留给当前会话的标题。
 *
 * ## 为什么要有这个槽
 *
 * 手机版只有一条窗口级顶栏（`apps/mobile` 的 `MobileAppBar`）。会话名原本在
 * `ConversationTab` 的 `ViewHeader` 里、是**正文上方另起的一行** —— 加上顶栏就是两条
 * 44px 的 chrome，还能看到「菜单按钮在上、标题在下一行」。现在标题并进顶栏、紧挨菜单
 * 按钮右侧，正文里只留**浮在消息面板上**的工具按钮（与 PC 的 `ViewHeader` 浮层同一套）。
 *
 * 会话名只有 `ConversationTab` 知道（会话 / 草稿 / 工作区兜底都归它），而顶栏在手机壳
 * 里 —— 两边不在同一棵子树。所以顶栏放一个**具名 DOM 槽**，`ConversationTab` 在单标签
 * 模式（没有标签条）下用 portal 把标题节点送进去。**工具按钮不进这里**：快捷功能 / 终端
 * / 文件那些入口属于消息面板的浮层。
 *
 * ## 为什么是模块级注册表而不是 React Context
 *
 * 提供方（手机壳）与消费方（`ConversationTab`）在同一棵 React 树里，Context 也能做；
 * 但 `ChatPanel` 要靠「这个壳有没有槽」来决定消息区顶部要不要为工具条浮层让位。
 * 它和顶栏之间隔了好几层，也不关心 React 父子关系 —— 用 `useSyncExternalStore` 的
 * 模块级快照，任何组件一问即知。
 *
 * 槽位只在手机壳登记；web / desktop / 扩展都没有，`useMobileConversationHeaderSlot()`
 * 返回 `null`，`ConversationTab` 就退回「标题留在工具条里」的老形态。
 */
import { useSyncExternalStore } from "react";

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): HTMLElement | null {
  return slot;
}

/** 顶栏挂载 / 卸载时登记槽位（`null` = 注销）；重复登记同一节点不发通知 */
export function setMobileConversationHeaderSlot(el: HTMLElement | null): void {
  if (slot === el) return;
  slot = el;
  for (const listener of listeners) listener();
}

/** 当前槽位节点（非 React 上下文里用；组件里请用下面的 hook） */
export function getMobileConversationHeaderSlot(): HTMLElement | null {
  return slot;
}

/** 订阅槽位；服务端渲染 / 首帧返回 `null`（槽位由手机壳挂载后才存在） */
export function useMobileConversationHeaderSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
