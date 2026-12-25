/**
 * 安装插件的 npm 依赖：POST /api/plugins/deps
 *
 * 走 `/api/plugins/install-task` 装的插件会自动装依赖。
 * 这个端点服务的是「插件是手工拷进目录的」——把写了 `dependencies`（`plugin.json` 或
 * `package.json`）的目录直接扔进 `~/.fizz/plugins`，然后点一下设置页的「安装依赖」。
 */
import { writableRoot } from '@/app/api/plugins/_lib/list'
import { jsonError } from '@/app/api/_lib/auth'
import {
  cancelPluginRootDeps,
  pluginRootDepsStatus,
  syncPluginRootDeps
} from '@/lib/server/plugin-deps'
import { invalidateConversationHooks } from '@/lib/server/conversation-hooks'

/** 查询当前插件根依赖安装是否正在跑：GET /api/plugins/deps */
export async function GET(): Promise<Response> {
  const root = writableRoot()
  if (!root) return jsonError(400, '找不到用户级插件目录')
  return Response.json({ ok: true, root: root.dir, ...pluginRootDepsStatus(root.dir) })
}

/**
 * 取消正在进行的插件依赖安装：DELETE /api/plugins/deps
 * 服务端终止同步依赖的 npm 进程树。插件安装任务由后台任务接口取消。
 */
export async function DELETE(): Promise<Response> {
  const root = writableRoot()
  if (!root) return jsonError(400, '找不到用户级插件目录')
  return Response.json({ ok: true, cancelled: cancelPluginRootDeps(root.dir) })
}

export async function POST(): Promise<Response> {
  const root = writableRoot()
  if (!root) {
    return jsonError(400, '找不到用户级插件目录')
  }

  const result = await syncPluginRootDeps({ rootDir: root.dir })
  if (!result.ok) {
    return jsonError(400, result.cancelled ? '已取消依赖安装' : result.output || '依赖安装失败')
  }
  // 之前因缺依赖而加载失败的插件，装好后要重新挂一遍（源码指纹没变，宿主不会自己发现）
  if (result.changed) await invalidateConversationHooks()
  return Response.json({
    ok: true,
    /** 本次是否真的安装了依赖或清理了旧残留（什么都没做时为 false） */
    changed: result.changed,
    root: root.dir,
    warnings: result.warnings,
    output: result.output
  })
}
