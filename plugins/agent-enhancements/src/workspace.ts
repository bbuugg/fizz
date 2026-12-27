/** 长驻插件跨工作区复用，能力边界必须在调用期读取，不能捕获挂载时的工作区。 */
import type { Context, WorkspaceInfo } from '@fizz/plugin'

export function isRemoteWorkspace(ctx: Context): boolean {
  try {
    return ctx.get<WorkspaceInfo>('workspace')?.remote === true
  } catch {
    // 设置页 / 全局挂载尚未绑定工作区；这里只判断边界，不读盘。
    return false
  }
}
