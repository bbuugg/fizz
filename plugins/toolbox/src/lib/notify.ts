/** 原站的 toast API 适配到宿主通知，不打包第二个 sonner 实例。 */
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
let notify: PluginClientRenderContext['notify'] | undefined
export function setNotify(value: typeof notify) { notify = value }
export const toast = {
  success: (message: string) => notify?.success(message),
  error: (message: string) => notify?.error(message),
  info: (message: string) => notify?.info(message),
  warning: (message: string) => notify?.warning(message),
}
