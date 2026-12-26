/**
 * 卸载插件：把那个插件**从磁盘上删掉**，并按需清理它留下的数据。
 *
 * ## 只认「扫盘扫到的插件」
 *
 * `pluginId` 是 manifest 里的**稳定 id**，所以这里先扫一遍、在结果里找它，再用描述符
 * 里的 `dir` 去删 —— **绝不拿客户端给的 id 直接当路径删**，否则一个请求就能删磁盘上
 * 任意文件。找到之后还要确认它在自己的插件根里。
 *
 * ## 默认保留数据，`deleteData: true` 才清
 *
 * 1. 模块缓存、插件模型与会话钩子缓存、长驻运行时 —— 每次卸载都清；
 * 2. **启用 / 停用名单与隐藏记录** —— 每次卸载都清（否则重装同 id 插件会继承旧状态）；
 * 3. **设置值、密钥密文、`ctx.storage` 数据目录** —— 默认**保留**，方便重装后继续用；
 *    只有请求带 `deleteData: true` 才一起清掉。
 *
 * 响应是**重扫后的完整列表**（与启停同一形状），前端直接覆盖即可 —— 卸载后界面当场就对了。
 */
import { dirname, resolve } from 'node:path'
import { rm } from 'node:fs/promises'
import { invalidatePluginModule } from '@fizz/plugin/loader'
import { beginPluginEdit, editingPlugin } from '@/lib/server/plugin-lifecycle'
import { discoverServerPlugins, invalidatePluginRegistry, pluginDataDir, pluginDataRoot } from '@/lib/server/plugin-roots'
import { refreshPluginModels  } from '@/lib/server/plugin-models'
import { invalidatePluginRuntime } from '@/lib/server/plugin-runtime'
import { domain } from '@/lib/server/state'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { clearPluginDiagnostics } from '../../../server/plugin-diagnostics'
import { listGlobal, writableRoot } from '../_lib/list'

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<{ pluginId?: string; deleteData?: boolean }>(request)

  const pluginId = typeof body?.pluginId === 'string' ? body.pluginId.trim() : ''
  if (!pluginId) return jsonError(400, '缺少 pluginId')
  if (editingPlugin(pluginId)) return jsonError(409, '插件正在变更')
  const edit = beginPluginEdit(pluginId)
  try {
    return await uninstall(pluginId, body?.deleteData === true)
  } finally {
    edit.release()
  }
}

async function uninstall(pluginId: string, deleteData: boolean): Promise<Response> {

  // 先扫盘再找：只卸真实存在的插件（见文件头「只认扫盘扫到的插件」）
  const descriptors = await discoverServerPlugins({ refresh: true })
  const item = descriptors.find((d) => d.id === pluginId) ?? null
  if (!item) return jsonError(404, '插件清单里没有它（可能已经卸载了）')
  // 插件永远是一个目录：删整个目录（入口 / helper / manifest 一起走）
  const root = writableRoot()
  const targetPath = resolve(item.dir)
  // 越界检查：删的一定在它自己的插件根里面
  if (!root || dirname(targetPath) !== resolve(root.dir)) {
    return jsonError(400, '这个插件的路径不在它的插件目录里，拒绝删除')
  }

  // 数据目录越界检查：卸载前先校验，避免删了插件文件才发现数据路径不合法
  const dataRoot = resolve(pluginDataRoot())
  const dataPath = resolve(pluginDataDir(pluginId))
  if (deleteData && dirname(dataPath) !== dataRoot) {
    return jsonError(400, '插件 id 不合法，拒绝删除数据目录')
  }

  try {
    await invalidatePluginRuntime(pluginId, { restart: false })
    await rm(targetPath, { recursive: true, force: true })
    clearPluginDiagnostics(pluginId)
    invalidatePluginModule(item.file)
    if (deleteData) {
      await rm(dataPath, { recursive: true, force: true })
      domain.deletePluginValues(pluginId)
    }
    const global = domain.getGlobalPluginSettings()
    domain.saveGlobalPluginSettings({
      disabled: global.disabled.filter((x) => x !== pluginId),
      hiddenActivities: global.hiddenActivities.filter((x) => x !== pluginId)
    })
  } finally {
    invalidatePluginRegistry()
  }
  await refreshPluginModels()
  return listGlobal()
}
