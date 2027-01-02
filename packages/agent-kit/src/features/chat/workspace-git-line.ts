/**
 * 会话行**第三行的「git 位」**：这一行回答「这条会话落在哪个工作树 / 有没有 git」。
 *
 * 有分支写分支名（等宽），没有就写状态（分离头指针 / 远端项目 / 目录不存在）。
 * 容器项目始终留空，运行态单独显示在项目图标左上角。
 * 悬停详情卡用的是同一份结果（口径不要两处各写一遍）。
 *
 * ## 优先级与「宁缺毋滥」
 *
 * 1. 容器项目不显示 git 位；其它项目的探测结果（`WorkspaceGitInfo`）最具体，优先；
 * 2. 没探测结果的再看项目的**静态属性**（远端 / 目录不在 —— 这几种侧栏根本不发
 *    `git status`，见 `AgentSidebar` 那段 effect）；
 * 3. 都不成立（普通本地项目、还在探测 / 探测失败）= `null`，不画 Git 信息。
 *
 * 不补猜测的 Git 状态；侧栏无 Git 信息时由 `conversation-row-meta.ts` 显示模型 / 助手身份。
 * 项目已被移除（没有 `workspace`）同样返回 `null` —— 归属那一行已经写了「（已删除的项目）」，
 * 再补一句 git 状态只是噪音。
 *
 * **非 git 仓库也留空**：这一格放的是「git 事实」，一个不是仓库的项目根本没有 git 可讲，
 * 写一句「非 git 仓库」只是在每一条会话行上重复一句否定（用户要的是「不是仓库就别显示」）。
 * 那一行的第三格高度仍然钉死（见 `AgentSidebar`），所以少一句话不会让整列错位。
 */
import type { AgentWorkspace } from "@fizz/workspace/workspace-types";

/** 侧栏探测到的、**项目级**的 git 事实 */
export type WorkspaceGitInfo =
  | { kind: "branch"; name: string }
  | { kind: "detached" }
  | { kind: "not-repo" };

/** 第三行 / 详情卡要画的那一句 */
export interface GitLineInfo {
  text: string;
  /** `true` = 分支名，用等宽字体；`false` = 状态说明 */
  mono: boolean;
}

/** 翻译函数（`useT()` 的返回值）：key 就是中文原文 */
type Translate = (key: string) => string;

export function gitLineOf(
  workspace: AgentWorkspace | undefined,
  info: WorkspaceGitInfo | undefined,
  t: Translate,
): GitLineInfo | null {
  // 项目已被移除：归属那一行已经说明，这里不再补一句
  if (!workspace) return null;
  if (workspace.container) return null;

  if (info?.kind === "branch") return { text: info.name, mono: true };
  if (info?.kind === "detached") return { text: t("分离头指针"), mono: false };
  // 不是仓库：没有 git 可讲，这一格留空（别写「非 git 仓库」占着位置）
  if (info?.kind === "not-repo") return null;

  // 下面这几种侧栏根本不发 `git status`（远端要起 SSH、容器没有 git、目录不在跑不通）
  if (workspace.remote) return { text: t("远端项目"), mono: false };
  if (workspace.dirMissing) return { text: t("目录不存在"), mono: false };

  // 普通本地项目：还在探测 / 探测失败 —— 这一格留空，别猜
  return null;
}
