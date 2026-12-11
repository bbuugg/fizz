/**
 * 「这个项目的 git 事实变了」这条**本地**通知（当前分支 / 是不是仓库）。
 *
 * ## 为什么要有它
 *
 * 会话侧栏每个会话行第三格显示的是**项目级**现值（分支名 / 非仓库 / 分离头指针），
 * 为了不每帧对每个项目起一次 `git status`，`AgentSidebar` 按工作区 id 只探测一次
 * （见那里的 `branchRequests`）。于是用户在「源代码管理」面板里初始化仓库、切换 /
 * 新建 / 重命名分支之后，侧栏那一格会一直停在旧值，直到刷新页面 —— 用户报的就是这个。
 *
 * 这里给「会改这些事实的写操作」一个统一出口：成功就喊一声，关心的人自己去重查。
 * **只报「哪个工作区变了」不带内容** —— 分支与仓库状态的唯一真源仍是 `git status`，
 * 这里只是「什么时候该再问一次」的信使（与 `fs-changed.ts` 同一套路）。
 *
 * ## 为什么不放到服务端
 *
 * 判据是「前端发起的写操作改了什么」，不是「文件系统变了什么」。服务端广播要额外维护
 * 一份事件类型与订阅，而真正需要刷新的只有本进程里的侧栏缓存。
 *
 * ## 语义
 *
 * - 进程内的单例事件通道（不是 `window` 事件）。
 * - 只在写操作**成功之后**调；失败别报（分支根本没变）。
 * - 参数是工作区 id（不是会话 id）：同项目的所有会话共用同一份 git 事实。
 */
const listeners = new Set<(workspaceId: string) => void>()

/** 喊一声「这个项目的当前分支 / 仓库状态可能变了」。**只在操作成功后调**。 */
export function notifyWorkspaceGitChanged(workspaceId: string): void {
  // 先取快照：回调里退订 / 新增都不影响这一轮派发
  for (const listener of [...listeners]) listener(workspaceId)
}

/** 订阅 git 事实变更通知；返回退订函数 */
export function subscribeWorkspaceGitChanged(
  cb: (workspaceId: string) => void,
): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
