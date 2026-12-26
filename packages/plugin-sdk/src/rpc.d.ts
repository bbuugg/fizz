import type { RpcCallContext } from './server'

type Contract<C> = { [M in keyof C]: { input: unknown; output: unknown } }
type Options = { workspaceId?: string }
/** 与 ctx.rpc 兼容，调用方只允许契约声明的方法、参数及返回类型。 */
export type RpcClient<C extends Contract<C>> = <M extends keyof C & string>(
  method: M,
  ...args: [C[M]['input']] extends [void] ? [input?: undefined, options?: Options] : [input: C[M]['input'], options?: Options]
) => Promise<C[M]['output']>

/** 服务端注册表。输入仍为 unknown，作者应在边界先校验再交给业务代码。 */
export type RpcHandlers<C extends Contract<C>> = {
  [M in keyof C]: (raw: unknown, call: RpcCallContext) => C[M]['output'] | Promise<C[M]['output']>
}
export type RpcMethods<C extends Contract<C>> = {
  [M in keyof C]: (input: C[M]['input'], call: RpcCallContext) => C[M]['output'] | Promise<C[M]['output']>
}
