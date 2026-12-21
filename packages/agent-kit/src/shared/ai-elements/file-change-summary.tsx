/**
 * 助手消息下方的**本轮改动汇总卡**：一行头（改了几个文件 + 总增删行）+
 * 每条被改文件一行（可点的路径 + 自己的增删行），
 * 超过 3 条时折叠成「显示另外 N 个文件」。
 *
 * 数据由 `shared/lib/file-changes.ts` 推导 —— 内置 `write` / `edit` 看入参，ACP 外部
 * agent 看它自己报的 `acpContent` diff；与工具卡里的 diff 同一套「只认成功」口径。
 *
 * 为什么独立一行、挂在正文之下：工具卡是**过程**（一轮结束会被折叠进「工具调用 ×N」），
 * 而「这一轮动了哪些文件」是用户最想一眼看到的**结果**；正文是模型说的话，也不该被塞进来。
 *
 * 点文件名 = 在右侧「文件」面板里打开这份文件（源码进编辑态）；文档预览在文件面板里
 * 切换，不再在行尾重复放眼睛按钮。原先消息底部那张独立的文档卡已经并进这张列表。
 */
import { useState } from 'react'
import { ChevronDown, Files } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useConversationOptional } from './conversation'
import {
  fileChangeDisplayPath,
  isOutsideWorkspace,
  type FileChange
} from '@fizz/agent-kit/shared/lib/file-changes'

/** 收起状态下最多显示几行（截图里是 3 行 + 一行「显示另外 N 个文件」） */
const VISIBLE_ROWS = 3

export function FileChangeSummary({
  changes,
  workspaceRoot = '',
  onOpen
}: {
  changes: FileChange[]
  /** 当前会话工作区根（判断「项目外」）；空串 = 不知道根，绝对路径都算项目外 */
  workspaceRoot?: string
  /**
   * 点文件名打开文件。
   *
   * 由宿主决定落点：主会话是在右侧面板里打开这份文件（`openFileTabOf`）。工作区外的
   * 路径不传也没用 —— 组件自己按 `workspaceRoot` 判「项目外」，那些行保持普通文字，
   * 点了不会有反应。
   */
  onOpen?: (change: FileChange) => void
}) {
  const tr = useT()
  const conversation = useConversationOptional()
  const [expanded, setExpanded] = useState(false)
  if (changes.length === 0) return null

  let additions = 0
  let deletions = 0
  for (const change of changes) {
    additions += change.additions
    deletions += change.deletions
  }
  const visible = expanded ? changes : changes.slice(0, VISIBLE_ROWS)
  const hidden = changes.length - visible.length

  return (
    <div className="mt-2 w-full overflow-hidden rounded-xl bg-sidebar">
      <div className="flex items-center gap-2 px-3 py-2">
        <Files className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="text-xs font-medium text-foreground">
          {tr('修改了 {count} 个文件', { count: changes.length })}
        </span>
        <span className="text-xs tabular-nums text-emerald-500">+{additions}</span>
        <span className="text-xs tabular-nums text-red-500">−{deletions}</span>
      </div>
      <div className="px-1.5 py-1">
        {visible.map((change) => {
          const outside = isOutsideWorkspace(change.path, workspaceRoot)
          // 工作区内显示相对路径（与文件面板一致），区外保持原样 + 「项目外」标签
          const shown = fileChangeDisplayPath(change.path, workspaceRoot)
          const canOpen = !!onOpen && !outside
          return (
            <div key={change.path} className="flex items-center gap-2 px-1.5 py-1">
              {outside ? (
                <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                  {tr('项目外')}
                </span>
              ) : null}
              {canOpen ? (
                <button
                  type="button"
                  onClick={() => onOpen?.(change)}
                  // 路径常比卡片宽：截断时靠原生 title 看全（不另挂 tooltip 层）
                  title={shown}
                  className="min-w-0 flex-1 truncate text-left text-xs text-foreground transition-colors hover:text-primary hover:underline"
                >
                  {shown}
                </button>
              ) : (
                <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={shown}>
                  {shown}
                </span>
              )}
              <span className="shrink-0 text-xs tabular-nums text-emerald-500">
                +{change.additions}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-red-500">−{change.deletions}</span>
            </div>
          )
        })}
        {hidden > 0 || expanded ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => {
              // 与消息里的其他折叠块一致：先退出贴底，再改变高度，避免视图被拽走。
              conversation?.holdScroll()
              setExpanded((prev) => !prev)
            }}
            className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {expanded
              ? tr('收起')
              : tr('显示另外 {count} 个文件', { count: hidden })}
            <ChevronDown
              className={cn('size-3.5 shrink-0 transition-transform', expanded && 'rotate-180')}
            />
          </button>
        ) : null}
      </div>
    </div>
  )
}
