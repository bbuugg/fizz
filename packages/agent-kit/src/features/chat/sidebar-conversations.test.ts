/**
 * 防回归：侧栏改成「一条会话时间线」之后，项目筛选的范围口径不能漂。
 *
 * 这几条用例钉住的是：归档会话不进列表、「已归档」组只收归档的并按归档时间倒序、
 * 项目筛选要带上 worktree 子树、worktree 老数据能按目录约定认出父项目、
 * 已删除工作区的会话在时间线 / 归档 / 搜索中都隐藏（不修改历史数据），
 * 筛选到已不存在的项目时列表为空而不是把全部会话放出来；拖动归档区高度不能触发行重排动画。
 */
import { describe, expect, it } from "vitest";
import type { AgentWorkspace } from "@fizz/contracts/types";
import type { ConversationSummary } from "@fizz/contracts/agent-api";
import {
  archivedSidebarConversations,
  descendantWorkspaceIds,
  sidebarConversationLayoutKey,
  visibleSidebarConversations,
  worktreeParentId,
} from "./sidebar-conversations";

function conversation(
  id: string,
  workspaceId: string,
  updatedAt: number,
  archivedAt?: number,
  pinnedAt?: number,
): ConversationSummary {
  return {
    id,
    workspaceId,
    title: id,
    messageCount: 0,
    createdAt: updatedAt,
    updatedAt,
    archivedAt,
    pinnedAt,
  };
}

function workspace(
  id: string,
  path: string,
  extra: Partial<AgentWorkspace> = {},
): AgentWorkspace {
  return { id, name: id, path, ...extra, createdAt: 0, updatedAt: 0 };
}

describe("sidebarConversationLayoutKey", () => {
  it("新数组或元信息刷新不改变布局依赖，拖动重渲染不误触发位置动画", () => {
    const rows = [conversation("a", "project", 10, 30), conversation("b", "project", 20, 25)];
    const refreshed = rows.map((row) => ({ ...row, title: "新标题", updatedAt: 100, unseen: true }));
    expect(sidebarConversationLayoutKey([...rows])).toBe(sidebarConversationLayoutKey(rows));
    expect(sidebarConversationLayoutKey(refreshed)).toBe(sidebarConversationLayoutKey(rows));
  });

  it.each([
    ["重排", ["b", "a"]],
    ["新增", ["a", "b", "c"]],
    ["移除", ["a"]],
    ["清空", []],
  ])("%s 仍改变布局依赖，保留真实列表变化的位置动画", (_action, ids) => {
    const before = [{ id: "a" }, { id: "b" }];
    expect(sidebarConversationLayoutKey(ids.map((id) => ({ id })))).not.toBe(sidebarConversationLayoutKey(before));
  });

  it("序列化保留条目边界，不让标识里的分隔符混淆成员或顺序", () => {
    expect(sidebarConversationLayoutKey([{ id: "a,b" }, { id: "c" }]))
      .not.toBe(sidebarConversationLayoutKey([{ id: "a" }, { id: "b,c" }]));
    expect(sidebarConversationLayoutKey([])).not.toBe(sidebarConversationLayoutKey([{ id: "" }]));
  });
});

describe("archivedSidebarConversations", () => {
  const workspaces = [workspace("a", "/a"), workspace("b", "/b")];

  it("只留已归档的，按归档时间倒序（不看更新时间）", () => {
    const list = archivedSidebarConversations({
      conversations: [
        conversation("live", "a", 900),
        // 最近说过话但归档得更早：排在下面
        conversation("archived-old", "a", 800, 810),
        conversation("archived-new", "b", 100, 820),
      ],
      workspaces,
      filterWorkspaceId: null,
    });

    expect(list.map((item) => item.id)).toEqual(["archived-new", "archived-old"]);
  });

  it("没有归档时间的一条都不进列表", () => {
    expect(
      archivedSidebarConversations({
        conversations: [],
        workspaces,
        filterWorkspaceId: null,
      }),
    ).toEqual([]);
    expect(
      archivedSidebarConversations({
        conversations: [conversation("live", "a", 100)],
        workspaces,
        filterWorkspaceId: null,
      }),
    ).toEqual([]);
  });

  it("筛选项目时和时间线同一套范围（含 worktree 子树）", () => {
    const withWorktree = [
      workspace("parent", "/repo"),
      workspace("child", "/repo/.worktree/feat", {
        isWorktree: true,
        parentWorkspaceId: "parent",
      }),
      workspace("other", "/other"),
    ];
    const list = archivedSidebarConversations({
      conversations: [
        conversation("parent-archived", "parent", 100, 110),
        conversation("worktree-archived", "child", 200, 220),
        conversation("other-archived", "other", 300, 330),
      ],
      workspaces: withWorktree,
      filterWorkspaceId: "parent",
    });

    expect(list.map((item) => item.id)).toEqual([
      "worktree-archived",
      "parent-archived",
    ]);
  });

  it("筛到没有归档的项目时返回空（不是把全部归档放出来）", () => {
    expect(
      archivedSidebarConversations({
        conversations: [conversation("archived", "b", 100, 110)],
        workspaces,
        filterWorkspaceId: "a",
      }),
    ).toEqual([]);
  });
});

describe("visibleSidebarConversations", () => {
  it("按更新时间倒序，且跳过已归档", () => {
    const list = visibleSidebarConversations({
      conversations: [
        conversation("old", "a", 100),
        conversation("archived", "a", 300, 320),
        conversation("new", "b", 200),
      ],
      workspaces: [workspace("a", "/a"), workspace("b", "/b")],
      filterWorkspaceId: null,
    });

    expect(list.map((item) => item.id)).toEqual(["new", "old"]);
  });

  it("置顶的排最前、按置顶时间倒序，其余仍按更新时间倒序", () => {
    const list = visibleSidebarConversations({
      conversations: [
        // 更新时间最old的一条，靠置顶压到最前
        conversation("pinned-old", "a", 10, undefined, 500),
        conversation("pinned-new", "a", 20, undefined, 800),
        conversation("fresh", "a", 900),
      ],
      workspaces: [workspace("a", "/a")],
      filterWorkspaceId: null,
    });

    expect(list.map((item) => item.id)).toEqual([
      "pinned-new",
      "pinned-old",
      "fresh",
    ]);
  });

  it("更新时间再新也越不过置顶（置顶是第一排序键）", () => {
    const list = visibleSidebarConversations({
      conversations: [
        conversation("pinned", "a", 10, undefined, 100),
        conversation("touched-just-now", "a", 9_999),
      ],
      workspaces: [workspace("a", "/a")],
      filterWorkspaceId: null,
    });

    expect(list.map((item) => item.id)).toEqual(["pinned", "touched-just-now"]);
  });

  it("取消置顶（`pinnedAt` 清掉）后回到按更新时间的位置", () => {
    const before = visibleSidebarConversations({
      conversations: [
        conversation("pinned", "a", 10, undefined, 999),
        conversation("newer", "a", 500),
      ],
      workspaces: [workspace("a", "/a")],
      filterWorkspaceId: null,
    });
    expect(before.map((item) => item.id)).toEqual(["pinned", "newer"]);

    const after = visibleSidebarConversations({
      conversations: [conversation("pinned", "a", 10), conversation("newer", "a", 500)],
      workspaces: [workspace("a", "/a")],
      filterWorkspaceId: null,
    });
    expect(after.map((item) => item.id)).toEqual(["newer", "pinned"]);
  });

  it("筛选项目时把 worktree 子树一起算进来", () => {
    const workspaces = [
      workspace("parent", "/repo"),
      workspace("child", "/repo/.worktree/feat", {
        isWorktree: true,
        parentWorkspaceId: "parent",
      }),
      workspace("other", "/other"),
    ];

    const list = visibleSidebarConversations({
      conversations: [
        conversation("p", "parent", 1),
        conversation("c", "child", 3),
        conversation("o", "other", 2),
      ],
      workspaces,
      filterWorkspaceId: "parent",
    });

    expect(list.map((item) => item.id)).toEqual(["c", "p"]);
  });

  it("筛选到具体 worktree 时只留它自己的会话", () => {
    const workspaces = [
      workspace("parent", "/repo"),
      workspace("child", "/repo/.worktree/feat", {
        isWorktree: true,
        parentWorkspaceId: "parent",
      }),
    ];

    const list = visibleSidebarConversations({
      conversations: [
        conversation("p", "parent", 1),
        conversation("c", "child", 2),
      ],
      workspaces,
      filterWorkspaceId: "child",
    });

    expect(list.map((item) => item.id)).toEqual(["c"]);
  });

  it("筛选的项目已不在清单里时返回空列表，而不是放出全部会话", () => {
    const list = visibleSidebarConversations({
      conversations: [conversation("a", "a", 1)],
      workspaces: [workspace("a", "/a")],
      filterWorkspaceId: "gone",
    });

    expect(list).toEqual([]);
  });
});

describe.each([
  ["时间线", visibleSidebarConversations, undefined],
  ["归档", archivedSidebarConversations, 100],
] as const)("已删除工作区的会话（%s）", (_name, select, archivedAt) => {
  it.each([undefined, "match"])("无筛选或搜索命中也不显示，且不删除原始会话：query=%s", (query) => {
    const conversations = [
      conversation("match-existing", "existing", 10, archivedAt),
      conversation("match-deleted", "deleted", 20, archivedAt, 50),
    ];
    const workspaces = [workspace("existing", "/existing")];
    expect(select({ conversations, workspaces, filterWorkspaceId: null, query }).map((item) => item.id))
      .toEqual(["match-existing"]);
    expect(conversations.map((item) => item.id)).toEqual(["match-existing", "match-deleted"]);
    expect(select({ conversations, workspaces, filterWorkspaceId: "deleted", query })).toEqual([]);
  });

  it("工作区删除后立即隐藏；目录缺失或父项目删除但自身仍登记的 worktree 继续显示", () => {
    const conversations = [conversation("history", "existing", 10, archivedAt)];
    const workspaces = [workspace("existing", "/existing", { dirMissing: true, isWorktree: true, parentWorkspaceId: "deleted" })];
    expect(select({ conversations, workspaces, filterWorkspaceId: null })).toEqual(conversations);
    expect(select({ conversations, workspaces: [], filterWorkspaceId: null })).toEqual([]);
  });
});

describe("标题搜索（query）", () => {
  const workspaces = [workspace("a", "/a"), workspace("b", "/b")];

  it("时间线只留标题命中的，大小写不敏感、前后空白忽略", () => {
    const list = visibleSidebarConversations({
      conversations: [
        conversation("Fix-Login", "a", 300),
        conversation("deploy", "b", 200),
      ],
      workspaces,
      filterWorkspaceId: null,
      query: "  fix-LOGIN ",
    });

    expect(list.map((item) => item.id)).toEqual(["Fix-Login"]);
  });

  it("空词 / 纯空白 = 不过滤", () => {
    const list = visibleSidebarConversations({
      conversations: [conversation("a1", "a", 1), conversation("b1", "b", 2)],
      workspaces,
      filterWorkspaceId: null,
      query: "   ",
    });

    expect(list.map((item) => item.id)).toEqual(["b1", "a1"]);
  });

  it("归档组与时间线同一套口径：搜索也收窄归档区段", () => {
    const list = archivedSidebarConversations({
      conversations: [
        conversation("keep", "a", 100, 110),
        conversation("drop", "a", 200, 210),
      ],
      workspaces,
      filterWorkspaceId: null,
      query: "kee",
    });

    expect(list.map((item) => item.id)).toEqual(["keep"]);
  });

  it("搜索与项目筛选同时生效（取交集）", () => {
    const list = visibleSidebarConversations({
      conversations: [
        conversation("task-a", "a", 1),
        conversation("task-b", "b", 2),
      ],
      workspaces,
      filterWorkspaceId: "a",
      query: "task",
    });

    expect(list.map((item) => item.id)).toEqual(["task-a"]);
  });
});

describe("worktreeParentId", () => {
  it("优先用登记的 parentWorkspaceId", () => {
    const workspaces = [
      workspace("parent", "/repo"),
      workspace("child", "/elsewhere", {
        isWorktree: true,
        parentWorkspaceId: "parent",
      }),
    ];

    expect(worktreeParentId(workspaces[1], workspaces)).toBe("parent");
    expect(descendantWorkspaceIds("parent", workspaces)).toEqual(
      new Set(["parent", "child"]),
    );
  });

  it("老数据没有 parentWorkspaceId 时按 .worktree 目录约定回退（含 Windows 分隔符）", () => {
    const posix = [
      workspace("parent", "/repo"),
      workspace("child", "/repo/.worktree/feat", { isWorktree: true }),
    ];
    const windows = [
      workspace("parent", "C:\\repo"),
      workspace("child", "C:\\repo\\.worktree\\feat", { isWorktree: true }),
    ];

    expect(worktreeParentId(posix[1], posix)).toBe("parent");
    expect(worktreeParentId(windows[1], windows)).toBe("parent");
  });

  it("父项目已删除时返回 null（由调用方退回顶层）", () => {
    const workspaces = [
      workspace("child", "/repo/.worktree/feat", {
        isWorktree: true,
        parentWorkspaceId: "gone",
      }),
    ];

    expect(worktreeParentId(workspaces[0], workspaces)).toBeNull();
  });
});
