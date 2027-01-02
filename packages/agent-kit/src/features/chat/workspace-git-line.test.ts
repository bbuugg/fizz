/**
 * 防回归：会话行第三行的「git 位」只在真有 git 可说时才写字。
 *
 * 这条口径只在 `workspace-git-line.ts` 一份（行与悬停详情卡共用）。这里钉住的是：
 * 容器项目始终留空；其它项目探测结果（分支 / 分离头指针）优先、静态属性（远端 / 目录不在）兜底、
 * **非 git 仓库与什么都不知道时留空**（不再写一句「非 git 仓库」）；项目已被移除时也不补一句。
 */
import { describe, expect, it } from "vitest";
import type { AgentWorkspace } from "@fizz/workspace/workspace-types";
import { gitLineOf } from "./workspace-git-line";

/** 中文当 key：直接把 key 原样返回，断言里读的就是原文 */
const t = (key: string): string => key;

function workspace(extra: Partial<AgentWorkspace> = {}): AgentWorkspace {
  return { id: "w1", name: "项目", path: "/w1", ...extra, createdAt: 0, updatedAt: 0 };
}

describe("gitLineOf", () => {
  it("有分支：分支名用等宽字体", () => {
    expect(gitLineOf(workspace(), { kind: "branch", name: "feat/sidebar" }, t)).toEqual({
      text: "feat/sidebar",
      mono: true,
    });
  });

  it("非 git 仓库：整段留空（不是仓库就没有 git 可讲）", () => {
    expect(gitLineOf(workspace(), { kind: "not-repo" }, t)).toBeNull();
  });

  it("分离头指针：写明状态", () => {
    expect(gitLineOf(workspace(), { kind: "detached" }, t)).toEqual({
      text: "分离头指针",
      mono: false,
    });
  });

  it("远端项目没有探测结果：写「远端项目」而不是留空", () => {
    expect(gitLineOf(workspace({ remote: { hostId: "h1" } }), undefined, t)).toEqual({
      text: "远端项目",
      mono: false,
    });
  });

  it("容器项目：不显示 git 位，也不拿缓存的分支兜底", () => {
    const container = workspace({ container: { slug: "s1", image: "node", createdAt: 0 } });
    expect(
      gitLineOf(container, undefined, t),
    ).toBeNull();
    expect(gitLineOf(container, { kind: "branch", name: "main" }, t)).toBeNull();
    expect(gitLineOf(container, { kind: "detached" }, t)).toBeNull();
  });

  it("目录不在：写「目录不存在」", () => {
    expect(gitLineOf(workspace({ dirMissing: true }), undefined, t)).toEqual({
      text: "目录不存在",
      mono: false,
    });
  });

  it("普通本地项目还没探测到：留空，不猜", () => {
    expect(gitLineOf(workspace(), undefined, t)).toBeNull();
  });

  it("项目已被移除：留空（归属那行已经写了「已删除的项目」）", () => {
    expect(gitLineOf(undefined, { kind: "branch", name: "main" }, t)).toBeNull();
  });
});
