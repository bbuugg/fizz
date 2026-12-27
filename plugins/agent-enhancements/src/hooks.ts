/** 模块使用已知宿主 hook 的参数契约；通用 HooksService 只暴露 unknown[]，在注册边界收窄。 */
import type { Context, HookName } from '@fizz/plugin'

export function onHook<Args extends unknown[], Result>(
  ctx: Context,
  name: HookName,
  listener: (...args: Args) => Result
) {
  return ctx.hooks.on(name, (...args) => listener(...args as Args))
}
