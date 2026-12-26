import type { Context } from '../dist/plugin/context'
import type { PluginRuntimeMode } from '../dist/plugin/types'

/** process 没有续轮、任务服务或同步整表装饰能力。 */
export type RuntimeContext<Mode extends PluginRuntimeMode> = Mode extends 'host' ? Context :
  Omit<Context, 'tasks' | 'turns' | 'tools'> & { readonly tools: Omit<Context['tools'], 'decorate'> }

export type * from '../dist/plugin/types'
export type { Context, Fork } from '../dist/plugin/context'
export type { RpcHandler, RpcCallContext, RpcHandleOptions } from '../dist/plugin/services/rpc'
export type { UiSettingItem, PluginSettingValue } from '../dist/plugin/services/ui'
