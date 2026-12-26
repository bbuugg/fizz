/**
 * 插件依赖的服务端入口：把某个插件根下各插件的依赖交给 `@fizz/plugin/deps` 逐个装进
 * **各插件自己的目录**（非扁平，`<pluginDir>/node_modules`）。
 *
 * 这一层只干两件事：
 * 1. 按根的绝对路径筛出属于它的插件（带上各自的 `dir`，扫描时目录名不一定等于 id 的场景由扫描侧给出真值）；
 * 2. 把 npm 的输出接进服务端日志与 appLog —— 装依赖失败时那是唯一的解释。
 */
import { resolve } from 'node:path'
import {
  cancelRootDependencySync,
  rootDependencySyncStatus,
  syncRootDependencies
} from '@fizz/plugin/deps'
import type { SyncResult } from '@fizz/plugin/deps'
import { discoverServerPlugins } from './plugin-roots'
import { appLog } from '@fizz/workspace'

/**
 * 同步一个插件根下各插件的依赖。
 *
 * `changed`：本次是否真的装了依赖或清理了旧版根级共享安装的残留（没有任何插件声明依赖
 * 且没有旧残留时为 `false`，调用方据此决定是否重挂插件）。
 */
export async function syncPluginRootDeps(opts: {
  rootDir: string
  /** 只装指定插件的依赖（安装单个新插件时用）；缺省同步整个根下所有声明依赖的插件 */
  pluginId?: string
  signal?: AbortSignal
  log?: (line: string) => void
}): Promise<SyncResult & { changed: boolean }> {
  const rootDir = resolve(opts.rootDir)
  const all = await discoverServerPlugins()
  const owners = all
    .filter((plugin) => resolve(plugin.root) === rootDir)
    .filter((plugin) => !opts.pluginId || plugin.id === opts.pluginId)
    .map((plugin) => ({
      id: plugin.id,
      dir: plugin.dir,
      dependencies: plugin.manifest.dependencies
    }))
  const result = await syncRootDependencies({
    rootDir,
    owners,
    partial: !!opts.pluginId,
    signal: opts.signal,
    log: (line) => {
      opts.log?.(line)
      console.log(`[server] ${line}`)
      appLog.info('plugin', '依赖安装', line)
    }
  })
  return { ...result, changed: result.changed }
}

/** 查询某个插件根是否正在安装依赖（供前端轮询 / 判断取消按钮状态） */
export function pluginRootDepsStatus(rootDir: string): ReturnType<typeof rootDependencySyncStatus> {
  return rootDependencySyncStatus(rootDir)
}

/** 取消正在进行的插件依赖安装（真正终止 npm 进程树，不依赖桌面 IPC 是否透传 fetch signal） */
export function cancelPluginRootDeps(rootDir: string): boolean {
  return cancelRootDependencySync(rootDir)
}
