/**
 * 以**后台任务**方式安装插件（插件库、Git 或上传文件清单），返回 `{ taskId }` 供前端弹窗
 * 轮询 `GET /api/background-tasks/:id` 查看步骤与日志、调 `POST /api/background-tasks/:id/cancel` 取消。
 *
 * 为什么要走后台任务而不是长请求：desktop 的 IPC 桥不透传 `AbortSignal` 也不支持流式响应，
 * 关掉弹窗 / 断连不能等同于用户点了「取消安装」（AGENTS.md 耗时任务硬约束）。
 * 取消与日志全部由 `background-tasks.ts` 负责；`run` 结束前会等撤回清理做完才返回。
 */
import type { PluginUpdateTarget } from '@fizz/agent-client/api-contract'
import { startBackgroundTask } from '@/lib/server/background-tasks'
import { parseJsonBody } from '@/app/api/_lib/auth'
import { runPluginInstall, type PluginInstallTaskInput } from '@/lib/server/plugin-installer'
import { runPluginUpdates } from '@/lib/server/plugin-updates'
import { discardGitPluginPreview, pluginGitUrl, previewGitPlugin } from '@/lib/server/plugin-git-preview'

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<{
    taskId?: string
    previewOnly?: boolean
    revision?: string
    previewId?: string
    discardPreviewId?: string
    replaceId?: string
    update?: boolean
    source?: PluginInstallTaskInput['source'] | 'catalog-updates' | 'plugin-updates'
    pluginIds?: string[]
    targets?: PluginUpdateTarget[]
    url?: string
    pluginId?: string
    files?: Array<{ path?: string; content?: string }>
  }>(request)

  if (typeof body?.discardPreviewId === 'string') {
    await discardGitPluginPreview(body.discardPreviewId)
    return Response.json({ ok: true })
  }

  let input: PluginInstallTaskInput | { source: 'plugin-updates'; targets: PluginUpdateTarget[]; update: true }
  let label: string
  if (body?.source === 'plugin-updates') {
    if (typeof body.taskId !== 'string' || !body.taskId.trim() ||
        !Array.isArray(body.targets) || body.targets.length === 0 || body.targets.length > 200 ||
        !body.targets.every(target => target && (target.source === 'catalog' || target.source === 'online') &&
          typeof target.pluginId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(target.pluginId))) {
      return Response.json({ error: '批量更新参数不合法' }, { status: 400 })
    }
    // 同 ID 不允许跨来源重复提交；由确认清单决定本次选择的来源。
    const seen = new Set<string>()
    const targets = body.targets.filter(target => {
      if (seen.has(target.pluginId)) return false
      seen.add(target.pluginId)
      return true
    }).map(({ source, pluginId }) => ({ source, pluginId }))
    input = { source: 'plugin-updates', targets, update: true }
    label = `全部待更新插件（${targets.length}）`
  } else if (body?.source === 'catalog-updates') {
    if (typeof body.taskId !== 'string' || !body.taskId.trim() ||
        !Array.isArray(body.pluginIds) || body.pluginIds.length === 0 || body.pluginIds.length > 200 ||
        !body.pluginIds.every(id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id))) {
      return Response.json({ error: '批量更新参数不合法' }, { status: 400 })
    }
    input = { source: 'plugin-updates', targets: [...new Set(body.pluginIds)].map(pluginId => ({ source: 'catalog', pluginId })), update: true }
    label = `全部待更新插件（${input.targets.length}）`
  } else if (body?.source === 'catalog' && typeof body.pluginId === 'string' && body.pluginId.trim()) {
    input = { source: 'catalog', pluginId: body.pluginId.trim(), ...(body.update === true ? { update: true } : {}) }
    label = input.pluginId
  } else if (body?.source === 'git' && typeof body.url === 'string' && body.url.trim()) {
    try {
      input = {
        source: 'git', url: pluginGitUrl(body.url.trim()),
        ...(typeof body.revision === 'string' ? { revision: body.revision } : {}),
        ...(typeof body.previewId === 'string' ? { previewId: body.previewId } : {}),
        ...(body.update === true ? { update: true } : {})
      }
    } catch {
      return Response.json({ error: '请填写不含凭据、查询参数或片段的 HTTPS 仓库地址' }, { status: 400 })
    }
    label = 'Git 仓库'
  } else if (body?.source === 'upload' && Array.isArray(body.files) && body.files.length > 0) {
    input = { source: 'upload', files: body.files, ...(body.update === true ? { update: true } : {}) }
    label = '本地插件包'
  } else {
    return Response.json({ error: '安装参数不合法' }, { status: 400 })
  }

  if (body?.previewOnly) {
    if (input.source !== 'git' || typeof body.taskId !== 'string' || !body.taskId.trim()) {
      return Response.json({ error: '检测参数不合法' }, { status: 400 })
    }
    const url = input.url
    const task = startBackgroundTask({
      id: body.taskId.trim(), kind: 'plugin-preview', title: '检测 Git 插件',
      hardTimeoutMs: 120_000,
      run: async (signal, log, _report, commit) => {
        const preview = await previewGitPlugin(url, signal, log)
        try {
          // 检测刚完成时收到取消也要删暂存包，不能留下取消成功但仍占磁盘的源码。
          commit()
          return { result: JSON.stringify(preview) }
        } catch (err) {
          await discardGitPluginPreview(preview.previewId)
          throw err
        }
      }
    })
    return Response.json({ taskId: task.id }, { status: 202 })
  }

  const updating = input.update === true
  const task = startBackgroundTask({
    id: typeof body.taskId === 'string' ? body.taskId.trim() || undefined : undefined,
    kind: 'plugin-install',
    title: `${updating ? '更新' : '安装'}插件 ${label}`,
    detail: label,
    run: (signal, log, _report, commit) => input.source === 'plugin-updates'
      ? runPluginUpdates(input.targets, { signal, log, commit })
      : runPluginInstall(input, {
          signal, log, commit, replaceId: typeof body.replaceId === 'string' ? body.replaceId : undefined
        })
  })
  return Response.json({ taskId: task.id }, { status: 202 })
}
