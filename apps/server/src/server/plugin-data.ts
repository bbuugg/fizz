/** 选择性清理插件数据：先独占并停止运行时，再清理；插件目录 / 启停状态不变。 */
import { dirname, resolve } from 'node:path'
import { rm } from 'node:fs/promises'
import { parsePluginDataCategories } from '@fizz/plugin/plugin-data'
import { beginPluginEdit } from './plugin-lifecycle'
import { discoverServerPlugins, pluginDataDir, pluginDataRoot } from './plugin-roots'
import { invalidatePluginRuntime } from './plugin-runtime'
import { refreshPluginModels } from './plugin-models'
import { refreshEagerPlugins } from './plugin-observability'
import { domain, store } from './state'

export async function clearPluginData(pluginId: string, rawCategories: unknown, options: {
  signal: AbortSignal
  log: (line: string) => void
  commit: () => void
}): Promise<void> {
  const categories = parsePluginDataCategories(rawCategories)
  const { signal, log, commit } = options
  signal.throwIfAborted()
  const edit = beginPluginEdit(pluginId)
  let stopped = false
  try {
    const target = (await discoverServerPlugins({ refresh: true })).find(item => item.id === pluginId)
    if (!target) throw new Error('插件不存在或已卸载')
    const dataPath = resolve(pluginDataDir(target.id))
    if (dirname(dataPath) !== resolve(pluginDataRoot())) throw new Error('插件数据目录不合法，拒绝清理')
    signal.throwIfAborted()
    // 进入破坏性阶段后禁止取消；必须等运行时彻底回收，避免清理后旧缓存重新写回。
    commit()
    log('停止插件并回收任务与连接')
    await invalidatePluginRuntime(target.id, { restart: false })
    stopped = true
    if (categories.includes('storage')) {
      log('清理插件存储目录（包含插件保存的文件）')
      await rm(dataPath, { recursive: true, force: true })
    }
    if (categories.includes('settings') || categories.includes('secrets')) {
      log(`清理${categories.includes('settings') ? '设置值' : ''}${categories.includes('settings') && categories.includes('secrets') ? '和' : ''}${categories.includes('secrets') ? '密钥' : ''}`)
      domain.deletePluginValues(target.id, { settings: categories.includes('settings'), secrets: categories.includes('secrets') })
      await store.flush()
    }
    log('所选数据已清理；插件文件和启停状态保持不变')
  } finally {
    try {
      if (stopped) {
        // 恢复挂载期间仍独占变更锁，防止另一笔更新 / 卸载与恢复流程交错。
        edit.allowMount()
        log('刷新插件能力与常驻运行时')
        await refreshEagerPlugins(pluginId, { strict: true })
        await refreshPluginModels()
      }
    } finally { edit.release() }
  }
}
