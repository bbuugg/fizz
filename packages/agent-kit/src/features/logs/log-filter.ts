/**
 * 日志面板的筛选逻辑（纯函数，供 UI 与单测共用）。
 *
 * 两个虚拟分组不是服务端命名空间，只是前端筛选：
 * - `__all__`：全部日志；
 * - `__errors__`：「错误」分组，聚合所有命名空间里 level === 'error' 的条目。
 */
import type { AppLogEntry } from '@fizz/contracts/agent-api'

export const LOG_ALL_SCOPE = '__all__'
export const LOG_ERRORS_SCOPE = '__errors__'

/** 倒序（最新在前）+ 按虚拟分组 / 命名空间过滤 + 关键词（正文与 detail）过滤 */
export function filterLogEntries(
  entries: readonly AppLogEntry[],
  activeScope: string,
  keyword: string
): AppLogEntry[] {
  const kw = keyword.trim().toLowerCase()
  return entries
    .filter((entry) =>
      activeScope === LOG_ALL_SCOPE ||
      (activeScope === LOG_ERRORS_SCOPE ? entry.level === 'error' : entry.scope === activeScope)
    )
    // 正文与 `detail` 一起搜：detail 放的是外部命令原文、报错堆栈这类排查时最先
    // 要搜的东西，只搜 message 的话「搜得到标题、搜不到原因」。命名空间不参与匹配
    // —— 它已经是 Tab（选 Tab 就筛过了），再让关键词也命中它只会让结果变浑。
    .filter((entry) => !kw || `${entry.message}\n${entry.detail ?? ''}`.toLowerCase().includes(kw))
    .slice()
    .reverse()
}
