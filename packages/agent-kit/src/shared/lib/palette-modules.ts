/** 命令面板的宿主扩展协议。仅可信内置模块可注册 React 页面；第三方插件仍走 JSON / RPC 适配器。 */
import type { ReactNode, RefObject } from 'react'
import { paletteContextId, type PaletteProvider, type PaletteResultCache } from './palette-data'

export interface PalettePageTarget {
  moduleId: string
  pageId: string
  /** 仅在本次面板生命周期保留，不进 URL 或持久化。 */
  params?: unknown
}
export interface PaletteActions {
  /** 模块生命周期，供弹窗等跨越面板关闭的异步流程检查是否已被注销。 */
  signal: AbortSignal
  /** 根级输入词；自定义页面自己的输入词在 PalettePageProps.query。 */
  query: string
  push: (pageId: string, params?: unknown, query?: string) => void
  back: () => void
  close: () => void
  /** 先关闭面板，再执行；执行时仍须由业务模块校验权限与目标存在性。 */
  run: (action: () => void | Promise<void>) => void
}
export interface PaletteCommand {
  id: string
  title: string
  group: string
  icon?: ReactNode
  keywords?: string[]
  description?: string
  detail?: ReactNode
  shortcut?: string
  page?: boolean
  alwaysVisible?: boolean
  execute: () => void | Promise<void>
}
export interface PalettePageProps {
  active: boolean
  params: unknown
  query: string
  onQueryChange: (value: string) => void
  leading: ReactNode
  actions: PaletteActions
  listRef: RefObject<HTMLDivElement | null>
}
export interface PalettePage {
  id: string
  title: string
  description: string
  /** 默认本地 cmdk 过滤；正文搜索 / 目录浏览等页面应显式关闭。 */
  shouldFilter?: boolean
  /** 目录页等可覆盖 Enter / Backspace 的键位提示。 */
  enterLabel?: string
  backspaceLabel?: string
  /** 返回组件节点；不要直接在 render 中调用 hooks。 */
  render: (props: PalettePageProps) => ReactNode
  footer?: (props: PalettePageProps) => ReactNode
}
export interface PaletteContribution {
  commands?: readonly PaletteCommand[]
  providers?: readonly PaletteProvider[]
  /** 参数可影响标题 / 描述和数据源，不改变页身份。 */
  page?: (pageId: string, params: unknown) => PalettePage | undefined
}
export interface PaletteModule<C> {
  id: string
  /** 展示顺序，默认 0；插件适配模块后置，不依赖注册先后。 */
  order?: number
  /** 纯解析：每次渲染读取最新上下文，不在这里注册、发请求或调用 hooks。 */
  resolve: (context: C, actions: PaletteActions) => PaletteContribution
}
export interface PaletteRegistration<C> {
  id: string
  module: PaletteModule<C>
  /** 同 ID 卸载重装后仍是不同的身份，旧回调 / 缓存 / 页面不能复活。 */
  token: object
  /** 注销同步触发，数据源不必等下一次 React 提交才开始取消。 */
  signal: AbortSignal
  revision: number
}
export interface PaletteRegistry<C> {
  register: (module: PaletteModule<C>) => () => void
  unregister: (id: string) => void
  getSnapshot: () => readonly PaletteRegistration<C>[]
  subscribe: (listener: () => void) => () => void
}
// 页面缓存属于实例，搜索调度器在进程内共享；不同注册表也不能撞 Provider 的串行键。
let registrationSequence = 0
export function createPaletteRegistry<C>(): PaletteRegistry<C> {
  let snapshot: readonly PaletteRegistration<C>[] = []
  const listeners = new Set<() => void>()
  const controllers = new WeakMap<object, AbortController>()
  const publish = () => { for (const listener of listeners) listener() }
  const remove = (token: object) => {
    const next = snapshot.filter(entry => entry.token !== token)
    if (next.length === snapshot.length) return
    snapshot = next
    controllers.get(token)?.abort()
    publish()
  }
  return {
    register(module) {
      if (!module.id.trim()) throw new Error('Palette module id must not be empty')
      if (snapshot.some(entry => entry.id === module.id)) throw new Error(`Palette module already registered: ${module.id}`)
      const token = {}
      const controller = new AbortController()
      controllers.set(token, controller)
      snapshot = [...snapshot, { id: module.id, module, token, signal: controller.signal, revision: ++registrationSequence }]
      publish()
      return () => remove(token)
    },
    unregister(id) { const entry = snapshot.find(entry => entry.id === id); if (entry) remove(entry.token) },
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
/** 工作区 / 服务连接 / 修订是身份边界；不能把旧行的动作转投新的数据上下文。 */
export function scopedPaletteProviderKey(registration: { id: string; revision: number }, provider: PaletteProvider): string {
  return JSON.stringify([registration.id, registration.revision, provider.key, provider.contextKey, paletteContextId(provider.context)])
}
/** 一个祖先消失时，其后所有子页面都撤回；不让有效子页悬在已失效的路径下面。 */
export function retainPaletteStack<T>(stack: readonly T[], available: (page: T) => boolean): T[] {
  const invalid = stack.findIndex((page, index) => index > 0 && !available(page))
  return [...(invalid < 0 ? stack : stack.slice(0, invalid))]
}
export function prunePaletteCache(cache: PaletteResultCache, providerKeys: ReadonlySet<string>): void {
  for (const key of cache.keys()) {
    if (!providerKeys.has((JSON.parse(key) as [string])[0])) cache.delete(key)
  }
}
