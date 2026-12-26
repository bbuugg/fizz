/**
 * 按名称搜索工作区里的**文件与文件夹**：GET /api/workspaces/:id/files/search?q=&limit=
 *
 * 输入区 `@` 点名的数据源（见 `packages/agent-kit/src/features/chat/file-mentions.tsx`）。
 * 数据来自 `workspace-file-index.ts` 的**缓存清单**（一次列举、多次按键复用），忽略规则
 * 是文件树那一套 —— 所以 `node_modules` / `dist` / `.gitignore` 里的东西不会把结果挤满。
 *
 * 只搜**名称**（查询里带 `/` 时按相对路径匹配）。正文检索是 Agent 的 grep 工具，
 * 不是这条轻量接口的职责。
 */
import { domain } from '@/lib/server/state'
import { FILE_SEARCH_LIMIT, searchWorkspaceFiles } from '@/lib/workspace-file-search'
import { workspaceFilesBackend } from '@/lib/workspace-files'
import { jsonError } from '@/app/api/_lib/auth'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const url = new URL(request.url)
  const kind = url.searchParams.get('kind')
  const query = url.searchParams.get('q') ?? ''
  // `limit` 只用来「少要几条」，不能超过服务端上限（浮层最多也就展示这么多）
  const requested = Number(url.searchParams.get('limit') ?? '')
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(FILE_SEARCH_LIMIT, Math.floor(requested))
      : FILE_SEARCH_LIMIT
  try {
    return Response.json(
      await searchWorkspaceFiles(workspaceFilesBackend(workspace), query, {
        limit,
        kind: kind === 'dir' || kind === 'file' ? kind : undefined,
        // 缓存键用**工作区 id**：远端两个主机的根路径可能一模一样
        cacheKey: workspace.id
      })
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return jsonError(500, `搜索失败：${message}`)
  }
}
