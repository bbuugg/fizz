/**
 * 文件面板的正文搜索：GET /api/workspaces/:id/files/content-search?q=&path=&limit=
 *
 * 与只搜文件名的 `files/search` 是两条路：这里查的是文件**正文**里有没有这段文字
 * （字面量、不区分大小写），返回按文件分组的命中行。底层复用
 * `WorkspaceBackend.search`（本地 ripgrep / 远端 ssh 同一个入口），忽略规则与文件树一致。
 */
import { domain } from '@/lib/server/state'
import {
  CONTENT_SEARCH_LIMIT,
  CONTENT_SEARCH_MAX_QUERY_CHARS,
  searchWorkspaceContent
} from '@/lib/workspace-content-search'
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
  const query = url.searchParams.get('q') ?? ''
  if (query.trim().length > CONTENT_SEARCH_MAX_QUERY_CHARS) {
    return jsonError(400, `搜索词过长（上限 ${CONTENT_SEARCH_MAX_QUERY_CHARS} 个字符）`)
  }
  const subPath = url.searchParams.get('path') ?? ''
  const backend = workspaceFilesBackend(workspace)
  // 越界路径先挡在这里：backend.search 内部还会再 resolve 一次，但报错形状是 500
  let absPath: string
  try {
    /*
     * `stat` 和其它文件路由一样收**绝对路径**：本地 `fs.stat('src')` 按进程 cwd 解析，
     * 远端 `stat('src')` 也不是工作区内的地址。空串（`path` 没给）`resolve` 到工作区根，
     * 语义就是「不限定范围，搜全部」—— 不能拿空串去 stat（两端都回 null，于是报
     * 「搜索范围不存在：.」）。
     */
    absPath = backend.resolve(subPath)
  } catch {
    return jsonError(403, '路径越界')
  }
  // 起点不存在时给一句能看懂的话：真正走到 backend 是 `spawn … ENOENT`（像 rg 坏了）
  try {
    if (!(await backend.stat(absPath))) {
      return jsonError(404, `搜索范围不存在：${subPath || '.'}`)
    }
  } catch (err) {
    return jsonError(500, err instanceof Error ? err.message : String(err))
  }
  // `limit` 只用来「少要几条」，不能超过服务端上限
  const requested = Number(url.searchParams.get('limit') ?? '')
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(CONTENT_SEARCH_LIMIT, Math.floor(requested))
      : CONTENT_SEARCH_LIMIT
  try {
    return Response.json(await searchWorkspaceContent(backend, query, { subPath, limit }))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // 不再自带「搜索失败：」前缀：面板的 `ContentSearchResults` 会统一加，否则会重复两层
    return jsonError(500, message)
  }
}
