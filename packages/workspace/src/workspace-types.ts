/** 工作区类型：远端工作区引用、AgentWorkspace 与形态判断。 */
import type { ContainerProjectConfig } from './container-types'

/**
 * 远端工作区引用：目录在某个 SSH 主机上。
 *
 * 只存主机 id，不冗余主机名 / 用户名 —— 展示时从主机清单现查；凭据也只在
 * SSH 主机存储里（`SecretBox`），绝不下发到客户端。
 */
export interface RemoteWorkspaceRef {
  hostId: string
}

/** Agent 工作区：绑定的目录，工具只能在工作区内读写与执行命令 */
export interface AgentWorkspace {
  id: string
  /** 展示名（默认取目录名，可改） */
  name: string
  /**
   * 项目图标：上传图片的 data URL（`data:image/<mime>;base64,...`），缺省 = 用首字母徽标。
   * 走 JSON + base64 上传（桌面端 IPC 桥只认字符串），服务端按大小 / 类型校验后随工作区
   * 记录一起落盘 —— 不额外写文件，删项目自然跟着没。
   *
   * ⚠️ `addWorkspace` 是逐字段重建整条记录，重命名时必须原样保留此字段。
   */
  iconData?: string
  /**
   * 绝对路径。
   *
   * - 没有 `remote` 时是本机绝对路径；
   * - 有 `remote` 时是该 SSH 主机上的 **POSIX 绝对路径**（如 `/srv/app`）。
   */
  path: string
  /**
   * 是不是**worktree 项目**：从某个项目按分支拉出来的独立工作树，目录落在
   * `<工作树根目录>/<父项目 id>/<标识>`。侧栏把它嵌在父项目下。
   */
  isWorktree?: boolean
  /**
   * worktree 项目所属的**父项目**（源工作区）id：侧栏据层级嵌套。
   *
   * 老数据可能没有这个字段（加字段前创建的 worktree），侧栏会按目录约定
   * `<父目录>/.worktree/<标识>` 回退推断，所以不影响展示。
   */
  parentWorkspaceId?: string
  /**
   * 登记时的目录**现在不在了**（被删 / 被移走 / 被换成文件）。
   *
   * 由服务端的巡检置位与清除（`apps/server/src/server/workspace-health.ts`，30s 一轮），
   * 客户端**不用自己去查** —— 工作区清单本来就经 state ws 推快照，字段一变界面就跟着变。
   * 侧栏据此把图标标成 error 色并禁掉「往这个目录里放东西」的动作（新建会话等）。
   *
   * `path` 为空的虚拟工作区（「任务」）没有目录概念，**恒不置位**。
   */
  dirMissing?: boolean
  /**
   * 有这个字段就是**容器型项目**：目录由系统分配（用户不可选）、打开即起独立容器。
   * 缺省 = 普通（登记目录）项目，行为与加这个字段之前逐字一致。
   *
   * ⚠️ 重命名 / 重新登记都走 `addWorkspace`（逐字段重建整条记录），那边**必须保留**它，
   * 否则容器型项目会静默降级成普通项目（症状：打开它不再起容器）。
   */
  container?: ContainerProjectConfig
  /**
   * 有值 = **远端工作区**：目录在 `remote.hostId` 这台 SSH 主机上，`path` 是远端
   * POSIX 绝对路径。缺省 = 本机目录，行为与加这个字段之前逐字一致。
   *
   * ⚠️ 重命名 / 重新登记都走 `addWorkspace`（逐字段重建整条记录），必须原样保留；
   * 漏了会把远端工作区静默降级成本地工作区（症状：工具开始操作本机同名路径）。
   */
  remote?: RemoteWorkspaceRef
  /**
   * 有值 = 用户**移除**了这个项目（纪录还在，只是不再出现在列表里）。
   *
   * 为什么要留这一层：会话文件就写在 `<项目>/.fizz/conversation/` 里，项目记录一删，
   * 启动时扫盘就再也找不到它们 —— 用户「移除项目再加回来」就等于把会话全删了。
   * 现在移除只是打这个标记，`listWorkspaces` 把它滤掉；重新登记同一目录时
   * `addWorkspace` 命中既有记录、清掉标记，会话原样回来。
   *
   * 没有会话的项目走 `purgeWorkspace` 真删 —— 不留永远回不来的空壳记录。
   */
  removedAt?: number
  createdAt: number
  updatedAt: number
}

/** 判一个工作区是不是远端（缺省字段 = 老数据 = 本地） */
export function isRemoteWorkspace(
  workspace: Pick<AgentWorkspace, 'remote'> | null | undefined
): boolean {
  return !!workspace?.remote?.hostId
}

/**
 * 判一个工作区是不是容器型项目（缺省字段 = 老数据 = 普通目录项目）。
 *
 * 容器里跑的是我们自己的内置 Agent 运行时，**没有 ACP 客户端**：ACP agent 是服务端
 * 本机 spawn 的进程，既够不到容器内的目录，容器里也没有与它对接的那一端。服务端在
 * 容器轮次入口按 `workspace.container` 拒掉 ACP（见
 * `apps/server/src/server/container-projects/turn.ts`），前端的模型选择器按同一条判据
 * 把 ACP 分组置为不可选（见 `ModelSelect`）。别再各写一份 `!!workspace?.container`。
 */
export function isContainerWorkspace(
  workspace: Pick<AgentWorkspace, 'container'> | null | undefined
): boolean {
  return !!workspace?.container
}
