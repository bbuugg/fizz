/**
 * 输入区 `@` 点名文件的 UI：浮层列表 + 消息里的可点 chip。
 *
 * 点名现在是**编辑器里的节点**（`composer-editor.tsx` 的 mention 节点）：敲 `@` 弹浮层、
 * 选中插入、整段删、方向键跨过都由编辑器负责，输入框不再需要「镜像层 + 正则判据」。
 *
 * 本文件只剩三件与 React 挂钩的东西：
 * - `useFileMentions`：搜文件 / 打开文件的稳定回调；
 * - `FileMentionList`：浮层里的文件列表（渲染在 Composer 的玻璃 Popover 里）；
 * - `FileMentionChip` / `MentionChipElement`：**消息列表**里的可点 chip —— 那边是
 *   Streamdown 流式 markdown，不吃编辑器，点名按链接形态精确识别
 *   （见 `lib/streamdown-mentions.ts`），不靠正则猜。
 */
import { useCallback, useEffect, useRef } from 'react'
import type { FsSearchHit, FsSearchResult } from '@fizz/contracts/agent-api'
import { useConversationPanelContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useWorkspaceFileOpener } from '@fizz/agent-kit/features/files/open-file'
import { FileTypeIcon } from '@fizz/agent-kit/features/files/FileTreeRow'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { mentionDirOf, mentionNameOf } from '@fizz/agent-kit/shared/lib/file-mentions'
import {
  createMentionSearcher,
  type MentionSearcher
} from '@fizz/agent-kit/shared/lib/mention-search'

/**
 * 点名相关的稳定回调：搜文件（浮层用）与打开文件（点输入框里的点名用）。
 *
 * `app` / `workspaceId` 走 ref 现读：`app` 每次渲染都是新对象（流式期间每来一帧就换一次），
 * 放进 `useCallback` 依赖里会让 `search` 每帧都是新引用 —— 浮层那边按它做 effect 依赖，
 * 等于每次重渲染都重新搜一遍。
 *
 * 搜索本身再包一层 `createMentionSearcher`：同一个词不重复打接口、连打时节流、
 * 换工作区整体作废（见 `shared/lib/mention-search.ts`）。
 */
export function useFileMentions({
  app,
  workspaceId,
  panelKey
}: {
  app: AgentApp
  /** 文件路径相对哪个工作区（'' = 没有工作区，此时搜不到任何东西） */
  workspaceId: string
  /** 本输入框所属**标签**的 key：点开点名时文件要落进这颗标签自己的面板 */
  panelKey: string
}) {
  const { openFileTabOf } = useConversationPanelContext()
  const appRef = useRef(app)
  appRef.current = app
  const workspaceIdRef = useRef(workspaceId)
  workspaceIdRef.current = workspaceId

  const searcherRef = useRef<MentionSearcher | null>(null)
  if (!searcherRef.current) {
    searcherRef.current = createMentionSearcher({
      search: (query) => {
        const id = workspaceIdRef.current
        if (!id) return Promise.resolve({ entries: [] })
        return appRef.current.searchWorkspaceFiles(id, query)
      }
    })
  }
  // 换工作区 = 换了一棵树：缓存里的路径在新工作区里可能根本不存在
  useEffect(() => {
    searcherRef.current?.reset()
  }, [workspaceId])

  const search = useCallback(
    (query: string): Promise<FsSearchResult> => searcherRef.current!.search(query),
    []
  )

  const open = useCallback(
    (path: string) => {
      openFileTabOf(panelKey, path)
    },
    [openFileTabOf, panelKey]
  )

  return { search, open }
}

/**
 * `@` 浮层里的文件列表（渲染在 Composer 的玻璃 Popover 里）。
 *
 * ⚠️ 行是 `onMouseDown: preventDefault` + `onClick`：不拦 mousedown 的话，点下去的一瞬间
 * 输入框先失焦，Composer 那边「失焦即收起浮层」的守卫会把列表摘掉，点击落到空处。
 */
export function FileMentionList({
  hits,
  loading,
  truncated,
  activeIndex,
  onPick,
  onHover
}: {
  hits: FsSearchHit[]
  loading: boolean
  truncated: boolean
  activeIndex: number
  onPick: (hit: FsSearchHit) => void
  onHover: (index: number) => void
}) {
  const t = useT()
  const listRef = useRef<HTMLDivElement>(null)
  /**
   * 键盘选择要**跟着滚**：列表比浮层高时，↑↓ 走到看不见的那几行光标就"消失"了
   * （用户报过）。这里手动改滚动容器的 `scrollTop`，而不是 `scrollIntoView` ——
   * 后者会连带滚动外层页面（浮层是 Portal 到 body 的）。
   */
  useEffect(() => {
    const list = listRef.current
    const item = list?.children[activeIndex] as HTMLElement | undefined
    if (!list || !item) return
    const top = item.offsetTop
    const bottom = top + item.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight
    }
  }, [activeIndex, hits])
  return (
    <div
      ref={listRef}
      // `relative`：下面按 `offsetTop` 算滚动位置，它必须是滚动容器自己的偏移基准
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
    >
      {hits.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {loading ? t('正在搜索文件或文件夹…') : t('没有匹配的文件或文件夹')}
        </p>
      ) : (
        hits.map((hit, index) => {
          const dir = mentionDirOf(hit.path)
          const isDir = hit.kind === 'dir'
          return (
            <button
              key={hit.path}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              onMouseEnter={() => onHover(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(hit)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                index === activeIndex ? 'bg-foreground/10' : 'hover:bg-foreground/5'
              )}
            >
              <FileTypeIcon name={hit.name} kind={hit.kind} />
              <span className="max-w-[14rem] shrink-0 truncate text-sm text-foreground">
                {hit.name}
                {isDir && <span className="text-muted-foreground">/</span>}
              </span>
              {dir && (
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {dir}
                </span>
              )}
            </button>
          )
        })
      )}
      {truncated && hits.length > 0 && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {t('只显示了前 {count} 个匹配，再敲几个字缩小范围', { count: hits.length })}
        </p>
      )}
    </div>
  )
}

/**
 * 消息里的点名：正文里的**点名链接**（`[Tag.php](./src/api/Tag.php)`）被认出来之后
 * （见 `lib/streamdown-mentions.ts` 的 `mentionChipOfLink`），点一下在右侧文件面板打开它。
 *
 * 与输入框里的点名同一套观感：**图标 + 文件名**，没有 `@` 前缀。目录只做展示（文件夹
 * 图标、不可点）—— 文件面板的「打开」只认文件。
 *
 * ⚠️ 用可拆行的纯文字 span，不用原生 button / inline-flex：按钮仍是原子盒子，长文件名
 * 会整枚换行。span + break-all 先利用当前行剩余空间，保持文字基线，并保留按钮键盘语义。
 * 完整路径放进 `title`，鼠标悬停能看到。
 *
 * 没有宿主通道（容器工作台的片段渲染、项目管理助手）时**退回纯文字** —— 一个点了没反应
 * 的按钮比不可点更糟。
 */
export function FileMentionChip({
  path,
  source,
  kind = 'file'
}: {
  path: string
  source?: string
  kind?: 'file' | 'dir'
}) {
  const t = useT()
  const opener = useWorkspaceFileOpener()
  const name = mentionNameOf(path) || path
  const open = kind === 'file' ? opener : null
  const content = (
    <>
      <span className="mr-0.5 inline-block align-[-0.125em]" aria-hidden="true">
        <FileTypeIcon name={name} kind={kind} className="size-[1em]" />
      </span>
      {name}
    </>
  )
  if (!open) {
    return (
      <span className="inline whitespace-normal break-all text-primary" title={source ?? path}>
        {content}
      </span>
    )
  }
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={() => open.open(path)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open.open(path)
        }
      }}
      title={t('在文件面板中打开 {path}', { path })}
      // 与输入框里的点名同一套观感：只靠**文字颜色**标识，悬停才出下划线，没有底色边框。
      className="mx-0.5 inline cursor-pointer whitespace-normal break-all rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
    >
      {content}
    </span>
  )
}

/**
 * `mention-chip` 元素的 React 渲染器（注册在 `lib/streamdown.ts` 的 `components` 里）。
 *
 * 属性是 rehype 阶段原样塞进去的（`path` / `source` / `kind`），这里只做类型收窄 —— 拿不到
 * 路径就退回原文，绝不渲染一个空按钮。
 */
export function MentionChipElement(props: Record<string, unknown>) {
  const path = typeof props.path === 'string' ? props.path : ''
  const source = typeof props.source === 'string' ? props.source : undefined
  const kind = props.kind === 'dir' ? 'dir' : 'file'
  if (!path) return <>{source ?? null}</>
  return <FileMentionChip path={path} source={source} kind={kind} />
}
