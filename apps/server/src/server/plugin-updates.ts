/** 多来源插件批量更新：单一后台任务串行执行，每个插件仍使用安装器自己的校验、事务和回滚。 */
import { onlinePluginRepoUrl, type PluginUpdateTarget } from '@fizz/agent-client/api-contract'
import { runPluginInstall } from './plugin-installer'

export async function runPluginUpdates(
  targets: readonly PluginUpdateTarget[],
  options: { signal: AbortSignal; log: (line: string) => void; commit: () => void }
): Promise<void> {
  const { signal, log } = options
  const failures: string[] = []
  let completed = 0
  log(`开始批量更新 ${targets.length} 个插件；保留已完成更新，取消时仅回滚当前插件并停止后续更新`)
  try {
    for (const [index, target] of targets.entries()) {
      const { source, pluginId } = target
      signal.throwIfAborted()
      log(`[batch:${index + 1}/${targets.length}] 更新插件 ${pluginId}`)
      try {
        // 不能把整批的 commit 传给单插件：第一个插件提交后整批就会变得不可取消。
        // 安装器自身在提交前检查 signal；已完成插件保留，新取消只作用于当前插件。
        if (source === 'online') {
          // 仓库只从固定组织和确认 ID 推导；清单 ID 不一致时安装器必须拒绝，不能更新另一个插件。
          await runPluginInstall({ source: 'git', url: onlinePluginRepoUrl(pluginId), update: true }, { signal, log, replaceId: pluginId })
        } else {
          await runPluginInstall({ source: 'catalog', pluginId, update: true }, { signal, log })
        }
        completed++
        log(`已更新 ${pluginId}`)
      } catch (error) {
        if (signal.aborted) throw error
        const reason = error instanceof Error ? error.message : String(error)
        failures.push(`${pluginId}：${reason}`)
        log(`更新失败 ${pluginId}：${reason}；继续更新其余插件`)
      }
    }
    signal.throwIfAborted()
    log(`批量更新完成：成功 ${completed} 个，失败 ${failures.length} 个`)
    if (failures.length) throw new Error(`部分插件更新失败，已完成的更新予以保留：\n${failures.join('\n')}`)
    options.commit()
  } finally {
    if (signal.aborted) log(`批量更新已取消：已完成 ${completed} 个，失败 ${failures.length} 个；已完成的更新予以保留，其余插件未继续更新`)
  }
}
