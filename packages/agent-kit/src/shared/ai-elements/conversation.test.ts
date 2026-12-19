/**
 * 消息区滚动条自动隐藏回归：
 * - 默认滑块透明，只在用户手动滚动手势（滚轮 / 触摸 / 键盘 / 拖拽滑块）时点亮；
 * - 流式输出自动贴底属于程序化滚动，不能点亮滚动条；
 * - 仍保留 scrollbar-gutter 槽位，避免滚动条显隐导致内容宽度跳动。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const conversationSource = readFileSync(new URL("./conversation.tsx", import.meta.url), "utf8");

describe("Conversation 滚动条自动隐藏", () => {
  it("只由用户手势点亮滚动条，程序化滚动不触发", () => {
    expect(conversationSource).toContain("useAutoHideScrollbarState");
    expect(conversationSource).toContain('data-scrolling={scrollbarScrolling ? "true" : undefined}');
    expect(conversationSource).toContain("[&::-webkit-scrollbar-thumb]:bg-transparent");
    expect(conversationSource).toContain(
      "[&[data-scrolling=true]::-webkit-scrollbar-thumb]:bg-muted-foreground/35"
    );
    expect(conversationSource).toContain("markUserScroll(400)");
    expect(conversationSource).toContain("markUserScroll(1200)");
    expect(conversationSource).toContain('el.addEventListener("keydown", onKeyDown)');
    expect(conversationSource).toContain('el.addEventListener("pointerdown", onPointerDown');
    // scroll 事件只在用户手势窗口或拖拽滑块期间续期，程序化自动贴底不会点亮
    expect(conversationSource).toContain(
      "if (draggingScrollbarRef.current || Date.now() < userScrollHoldUntilRef.current)"
    );
    expect(conversationSource).toContain("data-message-scroll");
  });
});
