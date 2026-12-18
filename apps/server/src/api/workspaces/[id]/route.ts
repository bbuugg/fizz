/**
 * 单个工作区(项目)的操作。
 * - DELETE:移除工作区(级联 + 可选连 worktree 磁盘目录):三道闸与清理流程在
 *   `lib/server/projects.ts` 的 `removeProject`,与 AI 工具 `remove_project` 共用;
 * - PATCH:改名 / 改图标(body: `WorkspaceUpdateInput`，两者至少给一个)
 */
import type { WorkspaceDeleteInput, WorkspaceUpdateInput } from '@fizz/contracts/agent-api'
import { projectError, removeProject } from '@/lib/server/projects'
import { domain } from '@/lib/server/state'
import { normalizeIconData } from '@/lib/server/lib/workspace-icon'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const input = await parseJsonBody<WorkspaceDeleteInput>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')
  try {
    return Response.json(await removeProject(id, input))
  } catch (err) {
    const e = projectError(err)
    return jsonError(e.status, e.message)
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')

  const input = await parseJsonBody<WorkspaceUpdateInput>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')
  const name = input.name?.trim()
  const hasIcon = input.iconData !== undefined
  if (input.name !== undefined && !name) return jsonError(400, '名称不能为空')
  if (!name && !hasIcon) return jsonError(400, '名称与图标至少给一个')

  // 图标是随记录落盘的 data URL，这里只校验形状 / 类型 / 体积，不碰文件系统
  let iconData: string | null | undefined
  if (hasIcon) {
    try {
      iconData = normalizeIconData(input.iconData)
    } catch (err) {
      return jsonError(400, err instanceof Error ? err.message : '图标数据不合法')
    }
  }

  try {
    // 复用 addWorkspace 的更新分支:带 id + 原路径 = 只改这两个字段，其余标记原样保留
    return Response.json(
      await domain.addWorkspace({
        id,
        path: workspace.path,
        ...(name ? { name } : {}),
        ...(hasIcon ? { iconData } : {})
      })
    )
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
