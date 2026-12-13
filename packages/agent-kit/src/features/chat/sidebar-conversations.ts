/**
 * AI Agent 侧栏「会话平铺列表」的纯逻辑：worktree 归属、项目筛选范围、排序。
 *
 * 侧栏现在把**所有项目的会话并成一条时间线**（不再按项目折叠成树），项目只做筛选条件：
 * 选一个项目 = 把范围收到这个项目 + 它的 worktree 子树。这几条口径需要能单测，
 * 所以从 `AgentSidebar` 抽出来（那里只负责渲染）。
 *
 * ## worktree 的父项目怎么算
 *
 * 优先用登记的 `parentWorkspaceId`（创建时写入，父项目改名 / 路径变化都不受影响）；
 * 老数据没这个字段，按目录约定 `<父目录>/.worktree/<标识>` 回退推断。都认不出返回 `null`
 * —— 调用方把它当顶层项目（别让它从列表里消失）。
 */
import type { AgentWorkspace } from "@fizz/contracts/types";
import type { ConversationSummary } from "@fizz/contracts/agent-api";

/** 位置重排只看成员与顺序；数组换新、会话元信息刷新和容器高度变化都不应触发。 */
export function sidebarConversationLayoutKey(
  conversations: readonly Pick<ConversationSummary, "id">[],
): string {
  return JSON.stringify(conversations.map((conversation) => conversation.id));
}

export function worktreeParentId(
  worktree: AgentWorkspace,
  all: AgentWorkspace[],
): string | null {
  if (
    worktree.parentWorkspaceId &&
    all.some((w) => w.id === worktree.parentWorkspaceId)
  ) {
    return worktree.parentWorkspaceId;
  }
  const parent = all.find(
    (w) =>
      !w.isWorktree &&
      (worktree.path.startsWith(`${w.path}/.worktree/`) ||
        worktree.path.startsWith(`${w.path}\\.worktree\\`)),
  );
  return parent?.id ?? null;
}

/** 按父项目把 worktree 分桶（父项目不在了的 worktree 不进桶，由调用方退回顶层） */
export function groupWorktreesByParent(
  workspaces: AgentWorkspace[],
): Map<string, AgentWorkspace[]> {
  const byParent = new Map<string, AgentWorkspace[]>();
  for (const workspace of workspaces) {
    if (!workspace.isWorktree) continue;
    const parentId = worktreeParentId(workspace, workspaces);
    if (!parentId || !workspaces.some((w) => w.id === parentId)) continue;
    const list = byParent.get(parentId) ?? [];
    list.push(workspace);
    byParent.set(parentId, list);
  }
  for (const list of byParent.values())
    list.sort((a, b) => a.name.localeCompare(b.name));
  return byParent;
}

/**
 * 一个项目 + 它全部后代 worktree 的工作区 id（worktree 还能再套 worktree，用 BFS；
 * `seen` 兜住万一出现环的情况）。
 */
export function descendantWorkspaceIds(
  workspaceId: string,
  workspaces: AgentWorkspace[],
): Set<string> {
  const byParent = groupWorktreesByParent(workspaces);
  const ids = new Set<string>([workspaceId]);
  const queue = [workspaceId];
  for (let i = 0; i < queue.length; i++) {
    for (const child of byParent.get(queue[i]) ?? []) {
      if (ids.has(child.id)) continue;
      ids.add(child.id);
      queue.push(child.id);
    }
  }
  return ids;
}

/**
 * 侧栏要显示的会话：未归档，**先置顶时间倒序、再更新时间倒序**（见下方 `.sort` 的注释）；
 * `filterWorkspaceId` 非空时只留该项目（含 worktree 子树）里的会话。
 *
 * `workspaceId` 找不到对应工作区时不显示（包括置顶、归档与搜索结果）；
 * 这里只筛选视图，不删除历史会话文件。目录缺失但工作区仍登记的会话不受影响。
 */
/**
 * 标题搜索：空词 = 不过滤。只匹配**标题**（用户自己起的名字），不匹配项目名 ——
 * 项目由筛选负责，把项目名也塞进来会让「搜项目名」变成「列出该项目全部会话」。
 *
 * 大小写不敏感；标题可能是 `null`（老数据），按空串处理。
 */
function matchesQuery(title: string | null | undefined, keyword: string): boolean {
  if (!keyword) return true;
  return (title ?? "").toLowerCase().includes(keyword);
}

/**
 * 「已归档」组要显示的会话：只留带 `archivedAt` 的，按**归档时间**倒序。
 *
 * 排序不看 `updatedAt`：用户在这里找的是「我什么时候收起来的那条」，不是「最后一次说话」。
 * 归档状态只有 `archivedAt` 一个真源 —— 点开一条归档会话不会顺手把它捞回来。
 *
 * `filterWorkspaceId` 与时间线**同一套口径**（项目 + worktree 子树）：筛了项目却只在
 * 上面那条列表生效、归档组照样列全部，等于筛选没生效 —— 两组是同一个列表的两个区段，
 * 不是两个互不相干的清单。`query`（标题搜索）同理，两组也要一起收窄。
 * 与时间线一样，已删除工作区的会话不再显示。
 */
export function archivedSidebarConversations({
  conversations,
  workspaces,
  filterWorkspaceId,
  query,
}: {
  conversations: ConversationSummary[];
  workspaces: AgentWorkspace[];
  filterWorkspaceId: string | null;
  /** 标题搜索词；空 = 不过滤 */
  query?: string;
}): ConversationSummary[] {
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
  const scope = filterWorkspaceId
    ? descendantWorkspaceIds(filterWorkspaceId, workspaces)
    : null;
  const keyword = query?.trim().toLowerCase() ?? "";
  return conversations
    .filter(
      (conversation) =>
        workspaceIds.has(conversation.workspaceId) &&
        !!conversation.archivedAt &&
        matchesQuery(conversation.title, keyword) &&
        (!scope || scope.has(conversation.workspaceId)),
    )
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
}

export function visibleSidebarConversations({
  conversations,
  workspaces,
  filterWorkspaceId,
  query,
}: {
  conversations: ConversationSummary[];
  workspaces: AgentWorkspace[];
  filterWorkspaceId: string | null;
  /** 标题搜索词；空 = 不过滤 */
  query?: string;
}): ConversationSummary[] {
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
  const scope = filterWorkspaceId
    ? descendantWorkspaceIds(filterWorkspaceId, workspaces)
    : null;
  const keyword = query?.trim().toLowerCase() ?? "";
  return conversations
    .filter(
      (conversation) =>
        workspaceIds.has(conversation.workspaceId) &&
        !conversation.archivedAt &&
        matchesQuery(conversation.title, keyword) &&
        (!scope || scope.has(conversation.workspaceId)),
    )
    /**
     * 排序只有这一份口径：**先置顶时间倒序、再更新时间倒序**。
     *
     * 置顶的排在最上面，刚钉的更靠前（`pinnedAt` 缺省按 0 计，于是「钉住的」整体压过
     * 「没钉的」，两组内部再按各自的时间排）。别把置顶拆成一个独立分组 —— 它只是排序，
     * 会话仍是同一条时间线；拆成组就会长出第二套搜索 / 筛选口径。
     *
     * ⚠️ 只在这里排：服务端 `listConversations` 仍按 `updatedAt` 排（它不承担侧栏的置顶
     * 语义，命令面板 / 调度器也不该跟着变），需要置顶顺序的只有这条时间线。
     */
    .sort(
      (a, b) =>
        (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || b.updatedAt - a.updatedAt,
    );
}
