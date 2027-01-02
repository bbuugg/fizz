/**
 * 提交信息生成与 worktree 管理的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用。
 */

export interface GitCommitMessageInput {
  taskId: string;
  conversationId?: string;
  /** 内置模型路径（与 modelId 成对提供；acpAgentId 未给时必填） */
  configId?: string;
  modelId?: string;
  /** ACP agent 路径：走一次性外部 agent 会话生成（acpAgentId 给定时优先于内置模型） */
  acpAgentId?: string;
  /** ACP agent 广告的模型 id（可选；不传用 agent 默认模型） */
  acpModelId?: string;
}

export type GitCommitMessageResult =
  | { message: string }
  | { canceled: true }
  | { detached: true; taskId: string };

/**
 * 在某个项目下创建 worktree 的入参（POST /api/workspaces/:id/worktree）。
 *
 * 服务端据此在 `<源项目目录>/.worktree/<identifier>` 开一个 git worktree、
 * 从 `baseBranch` 新建分支，并把它登记成一个新的（worktree）项目。
 */
export interface WorktreeInput {
  /**
   * worktree 的英文标识：既是目录名（`.worktree/<identifier>`），也是新分支名的一部分。
   * 只允许字母 / 数字 / `-` `_` `.`，且不能是 `.` / `..`。
   */
  identifier: string;
  /** 新项目的展示名；留空 = 用 identifier */
  name?: string;
  /** 基线分支；留空 = 仓库当前分支 */
  baseBranch?: string;
}

/**
 * `.worktree/` 目录里扫出来的**候选 worktree**（GET /api/workspaces/:id/worktree）。
 *
 * 「管理工作区」弹窗据此列清单：用户挑一个还没登记过的，服务端把它补登记成
 * worktree 项目。已在列表里的（`workspaceId` 有值）会显示成「已加载」且不可再选。
 */
export interface WorktreeScanEntry {
  /** 目录名（= worktree 标识），也是 `<项目>/.worktree/<identifier>` 的最后一段 */
  identifier: string;
  /** worktree 目录的绝对路径 */
  path: string;
  /** 该 worktree 检出的分支名；不是合法 worktree / 读不到时为 null */
  branch: string | null;
  /** 这个目录是不是一个可以用的 git worktree（`.git` 指针存在） */
  isWorktree: boolean;
  /** 已经登记成工作区时是它的 id；未登记则没有这个字段 */
  workspaceId?: string;
}

/**
 * 加载（登记）一个已存在的 worktree 的入参
 * （POST /api/workspaces/:id/worktree/load）。
 *
 * 与 `WorktreeInput` 的区别：不建目录、不建分支，只是把磁盘上已有的目录
 * 收进工作区列表 —— 比如 worktree 是在别处手工 `git worktree add` 出来的。
 */
export interface WorktreeLoadInput {
  /** 同名时用扫描结果中的路径区分，服务端重新核对。 */
  path?: string;
  /** 工作树目录名（校验规则同 `WorktreeInput.identifier`） */
  identifier: string;
  /** 项目的展示名；留空 = 用 identifier */
  name?: string;
}
