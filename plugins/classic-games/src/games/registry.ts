import type { GameModule } from './runtime'

/** 构建为插件的单文件 JS；动态入口只延迟模块初始化，不访问外网。 */
const modules = import.meta.glob<GameModule>('./*/index.{js,ts}')

export function loadGame(id: string): Promise<GameModule> {
  const load = modules[`./${id}/index.js`] ?? modules[`./${id}/index.ts`]
  if (!load) return Promise.reject(new Error('Unknown game'))
  return load()
}

export const nativeGameIds = Object.keys(modules).map(path => path.split('/')[1]!)
