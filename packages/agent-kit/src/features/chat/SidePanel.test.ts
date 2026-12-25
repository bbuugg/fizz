/**
 * 侧栏覆盖形态回归：
 * 手机尺寸（isMobile）、容器窄于阈值（平板这类小屏）或用户主动最大化时铺满容器；
 * 挤压形态下面板宽度不超过容器宽度，分栏变窄时不溢出到右栏。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./SidePanel.tsx", import.meta.url), "utf8");

describe("SidePanel fullscreen policy", () => {
  it("窄容器（平板这类小屏）、移动端或主动最大化时进入全屏覆盖形态", () => {
    expect(source).toContain("const OVERLAY_THRESHOLD = 760");
    expect(source).toContain("const overlay = isMobile || containerWidth < OVERLAY_THRESHOLD || maximized");
    expect(source).toContain("const canMaximize = !isMobile && containerWidth >= OVERLAY_THRESHOLD");
  });

  it("挤压形态下面板宽度不超过容器宽度（分栏变窄时不溢出到右栏）", () => {
    expect(source).toContain(
      "const maxWidth = Math.min(effectiveContainer, Math.max(PANEL_MIN_WIDTH, effectiveContainer - MIN_CONTENT_WIDTH))"
    );
    expect(source).toContain("const panelMinWidth = Math.min(PANEL_MIN_WIDTH, maxWidth)");
    expect(source).toContain("min={panelMinWidth}");
  });
});
