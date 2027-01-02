/**
 * ACP 通用配置项（`permission mode` / `sandbox` / `multitask` 这类）的纯函数。
 *
 * 这些项的语义完全由 agent 定义，客户端只做两件事：
 * 1. 显示 agent 给的当前值（草稿页可能被用户改过，见 `resolveAcpOptionCurrent`）；
 * 2. 下发用户选的值，值必须仍在 agent 当前广告的候选里（见 `pruneAcpOptionValues`）。
 *
 * 单独抽出来是因为它们被 store（草稿合并）与界面（选项列）同时使用，且都需要单测；
 * 不涉及 React，也不发请求。
 */
import type { AcpConfigOptionState } from '@fizz/acp/session-types'

/** 草稿里记下的用户选择（`configId → 值`） */
export type AcpOptionValues = Readonly<Record<string, string | boolean>>

/**
 * 过滤草稿里记下的值：configId 已不在清单里、kind 变了、或值不在候选中就丢掉。
 *
 * agent 换模型 / 升级后候选可能变，留着旧值只会在建会话时下发失败（还会把界面
 * 显示成一个 agent 根本不认识的档）。
 */
export function pruneAcpOptionValues(
  options: readonly AcpConfigOptionState[] | null | undefined,
  values: AcpOptionValues | null | undefined
): Record<string, string | boolean> {
  const list = options ?? []
  const next: Record<string, string | boolean> = {}
  for (const [configId, value] of Object.entries(values ?? {})) {
    const option = list.find((item) => item.configId === configId)
    if (!option) continue
    if (option.kind === 'boolean') {
      if (typeof value === 'boolean') next[configId] = value
    } else if (
      typeof value === 'string' &&
      option.options.some((choice) => choice.value === value)
    ) {
      next[configId] = value
    }
  }
  return next
}

/** 界面显示用的当前值：用户改过且仍有效就用它，否则用 agent 报的 */
export function resolveAcpOptionCurrent(
  option: AcpConfigOptionState,
  values: AcpOptionValues | null | undefined
): string | boolean | null {
  const value = (values ?? {})[option.configId]
  if (value === undefined) return option.current
  if (option.kind === 'boolean') return typeof value === 'boolean' ? value : option.current
  return typeof value === 'string' && option.options.some((choice) => choice.value === value)
    ? value
    : option.current
}
