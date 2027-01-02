/**
 * 工作区清单主体：搜索框 + 工作区行 + 空态 —— 输入区的工作区下拉（`WorkspacePicker`）
 * 与侧栏项目筛选（`SidebarProjectFilter`）共用这一份。
 *
 * 只抽「清单本体」，**触发器 / 面板头尾动作 / 选中语义仍归调用方**：
 * - 前者在标题句 / 输入行的 pill 上，选中 = 切下一条消息的归属；
 * - 后者是一颗筛选图标，选中 = 只看这个项目，另带「所有项目」行。
 *
 * 行内元信息（2026-12 用户要求）：会话数用括号紧贴名字右侧，工作区位置跟在后面
 * （远端显示主机名），不再推到行尾；「项目设置」按钮 hover 才出现，绝对定位、不占布局
 * （与主机列表行尾那组按钮同一做法）。名字 + 数量 + 位置一行放不下时，hover 整行滑到行尾
 * （`hover-reveal` 跑马灯，与侧栏会话行同一套）。
 *
 * 过滤交给调用方（两处搜索字段口径不同：筛选面板只按名字 / 路径，下拉还认主机名），
 * 这里只负责把 `workspaces` 原样画出来。
 */
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import { Folder, Settings2 } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  PickerEmpty,
  PickerItem,
  PickerList,
  PickerSearch
} from '@fizz/ui/picker-panel'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { resetTruncatedName, revealTruncatedName } from '@fizz/agent-kit/shared/lib/hover-reveal'

export function WorkspacePickerList({
  workspaces,
  activeId = null,
  onSelect,
  keyword,
  onKeywordChange,
  searchPlaceholder,
  searchLabel,
  empty,
  autoFocus = false,
  iconOf,
  countOf,
  metaOf,
  onSettings,
  leading
}: {
  /** 已经按搜索词筛好的清单（空数组时画 `empty`） */
  workspaces: AgentWorkspace[]
  /** 当前选中的工作区 id；`null` = 没有选中（如侧栏的「所有项目」） */
  activeId?: string | null
  /** 选中一行（关面板 / 切归属这些副作用由调用方做） */
  onSelect: (workspace: AgentWorkspace) => void
  /** 搜索词（受控：关面板清空的时机在调用方） */
  keyword: string
  onKeywordChange: (keyword: string) => void
  searchPlaceholder: string
  searchLabel: string
  /** 零结果时的文案（「没有匹配的工作区」/「还没有工作区」两处不同） */
  empty: ReactNode
  /** 打开面板即聚焦搜索框。手机上必须为 false —— 软键盘会把面板顶到键盘下面 */
  autoFocus?: boolean
  /** 行首图标；不传是文件夹 */
  iconOf?: (workspace: AgentWorkspace) => ReactNode
  /** 紧贴名字右侧的会话数量（> 0 才画，括号包起来） */
  countOf?: (workspace: AgentWorkspace) => number
  /** 名字后面的工作区位置（本地路径 / 远端主机名）；不传就不画 */
  metaOf?: (workspace: AgentWorkspace) => string | undefined
  /**
   * 「项目设置」齿轮。hover 才浮现在行尾，**不占布局**。
   * 点击后关面板 / 打开弹窗的副作用由调用方在回调里做。
   */
  onSettings?: (workspace: AgentWorkspace) => void
  /** 列表最前面常驻的行（筛选面板的「所有项目」），不参与过滤 */
  leading?: ReactNode
}) {
  const t = useT()
  return (
    <>
      <PickerSearch
        autoFocus={autoFocus}
        value={keyword}
        onChange={(event) => onKeywordChange(event.target.value)}
        placeholder={searchPlaceholder}
        aria-label={searchLabel}
      />
      <PickerList>
        {leading}
        {workspaces.map((workspace) => {
          const count = countOf?.(workspace) ?? 0
          const meta = metaOf?.(workspace)
          return (
            <PickerItem
              key={workspace.id}
              value={workspace.id}
              icon={iconOf ? iconOf(workspace) : <Folder />}
              active={workspace.id === activeId}
              // 勾位**不常驻**：没选中时那一格不占位（否则名字 / 位置老早就被截断），
              // 真出现勾了才占一格（2026-12 用户要求）
              reserveCheck={false}
              // 选中即生效：先关面板再改归属 / 筛选（副作用由调用方给）
              onSelect={() => onSelect(workspace)}
              // 名字 + 数量 + 位置被挤成省略号时，hover 滑到行尾（与侧栏会话行同一套跑马灯）
              onMouseEnter={(event) => revealTruncatedName(event.currentTarget)}
              onMouseLeave={(event) => resetTruncatedName(event.currentTarget)}
              floatingAction={
                onSettings ? (
                  <button
                    type="button"
                    aria-label={t('打开 {name} 的项目设置', { name: workspace.name })}
                    title={t('项目设置')}
                    onClick={(event) => {
                      // 按钮浮在行上：别让点击顺带选中 / 关闭之外的副作用
                      event.stopPropagation()
                      onSettings(workspace)
                    }}
                    className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Settings2 className="size-3.5" />
                  </button>
                ) : undefined
              }
            >
              {workspace.name}
              {count > 0 ? (
                <span className="text-xs tabular-nums text-muted-foreground">({count})</span>
              ) : null}
              {meta ? (
                <span className="text-xs text-muted-foreground" title={meta}>
                  {' '}
                  · {meta}
                </span>
              ) : null}
            </PickerItem>
          )
        })}
        {workspaces.length === 0 ? <PickerEmpty>{empty}</PickerEmpty> : null}
      </PickerList>
    </>
  )
}
