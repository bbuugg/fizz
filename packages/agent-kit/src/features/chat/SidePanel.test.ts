/**
 * 侧栏覆盖形态回归：
 * 只有手机尺寸（isMobile）或用户主动最大化才铺满容器；
 * 平板 / 桌面即使容器宽度较窄，也应保持挤压形态，避免 iPad 上打开侧栏变成全屏。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./SidePanel.tsx", import.meta.url), "utf8");

describe("SidePanel fullscreen policy", () => {
  it("只在移动端或主动最大化时进入全屏覆盖形态", () => {
    expect(source).toContain("const overlay = isMobile || maximized");
    expect(source).toContain("const canMaximize = !isMobile");
    expect(source).not.toContain("containerWidth < OVERLAY_THRESHOLD");
    expect(source).not.toContain("OVERLAY_THRESHOLD");
  });

  it("挤压形态下面板宽度不超过容器宽度（分栏变窄时不溢出到右栏）", () => {
    expect(source).toContain(
      "const maxWidth = Math.min(effectiveContainer, Math.max(PANEL_MIN_WIDTH, effectiveContainer - MIN_CONTENT_WIDTH))"
    );
    expect(source).toContain("const panelMinWidth = Math.min(PANEL_MIN_WIDTH, maxWidth)");
    expect(source).toContain("min={panelMinWidth}");
  });
});
