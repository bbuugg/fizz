/**
 * 输入区 `@` 点名的 UI：混合浮层列表（文件 / 技能 / …）+ 消息里的可点 chip。
 *
 * 点名现在是**编辑器里的节点**（`composer-editor.tsx` 的 mention 节点）：敲 `@` 弹浮层、
 * 选中插入、整段删、方向键跨过都由编辑器负责。各来源按 `MentionProvider` 并行搜索，
 * 结果混装进同一个列表，按 `kind` 使用不同图标、插入不同节点、点击做不同处理。
 *
 * 本文件只剩三件与 React 挂钩的东西：
 * - `useMentions`：组合各 provider 的稳定搜索 / 打开回调；
 * - `FileMentionList`：浮层里的混合列表（渲染在 Composer 的玻璃 Popover 里）；
 * - `FileMentionChip` / `SkillMentionChip` / `MentionChipElement`：**消息列表**里的可点 chip ——
 *   那边是 Streamdown 流式 markdown，不吃编辑器，点名按链接形态精确识别
 *   （见 `lib/streamdown-mentions.ts`），不靠正则猜。
 */
import { useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { BookOpen, ChevronRight, File, Folder } from 'lucide-react'
import { useConversationPanelContext, AppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  openWorkspaceFileWithPlugin,
  requestOpenWorkspaceFile,
  useWorkspaceFileOpener
} from '@fizz/agent-kit/features/files/open-file'
import { FileTypeIcon } from '@fizz/agent-kit/features/files/FileTreeRow'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { mentionDirOf, mentionNameOf } from '@fizz/agent-kit/shared/lib/file-mentions'
import { createMentionSearcher } from '@fizz/agent-kit/shared/lib/mention-search'
import {
  mentionKinds,
  type MentionKind,
  searchMentionProviders,
  type MentionItem,
  type MentionProvider,
  type MentionSearchResult
} from '@fizz/agent-kit/shared/lib/mention-types'

/**
 * 点名相关的稳定回调：搜文件（浮层用）与打开文件（点输入框里的点名用）。
 *
 * `app` 每帧都变，走 ref 现读。切换工作区时换一份搜索缓存和回调，浮层在原词上重新搜。
 */
export function useMentions({
  app,
  workspaceId,
  panelKey
}: {
  app: AgentApp
  /** 文件路径相对哪个工作区（'' = 没有工作区，此时搜不到任何文件） */
  workspaceId: string
  /** 本输入框所属**标签**的 key：点开点名时文件要落进这颗标签自己的面板 */
  panelKey: string
}) {
  const { showSideTabOf, openSettingsTab } = useConversationPanelContext()
  const appRef = useRef(app)
  appRef.current = app

  const providers = useMemo<MentionProvider[]>(() => {
    const workspaceSearch = (kind?: 'file' | 'dir') => createMentionSearcher<MentionSearchResult>({
      search: async (query) => {
        const result = await appRef.current.searchWorkspaceFiles(workspaceId, query, undefined, kind)
        return {
          ...(result.truncated ? { truncated: true } : {}),
          ...(result.indexTruncated ? { indexTruncated: true } : {}),
          entries: result.entries.map((hit) => ({
            key: `file:${hit.kind}:${hit.path}`,
            kind: hit.kind,
            id: hit.path,
            label: hit.name,
            description: mentionDirOf(hit.path),
            providerId: 'file'
          }))
        }
      }
    })
    const searches = { all: workspaceSearch(), file: workspaceSearch('file'), dir: workspaceSearch('dir') }
    return [
      {
        id: 'file',
        kinds: ['file', 'dir'],
        search: (query, kind) => searches[kind === 'dir' || kind === 'file' ? kind : 'all'].search(query)
      },
      {
        id: 'skill',
        kinds: ['skill'],
        search: async (query) => {
          if (!appRef.current.skills) await appRef.current.reloadSkills()
          const data = appRef.current.skills
          if (!data) return { entries: [] }
          const disabled = new Set(data.settings.disabled)
          const keyword = query.trim().toLowerCase()
          const entries: MentionItem[] = data.skills
            .filter((skill) => !disabled.has(skill.id))
            .filter((skill) =>
              !keyword ||
              skill.name.toLowerCase().includes(keyword) ||
              skill.description.toLowerCase().includes(keyword)
            )
            .sort((a, b) => Number(b.name.toLowerCase().startsWith(keyword)) - Number(a.name.toLowerCase().startsWith(keyword)))
            .map((skill) => ({
              key: `skill:${skill.id}`,
              kind: 'skill',
              id: skill.name,
              label: skill.name,
              description: skill.description,
              providerId: 'skill',
              source: skill.source
            }))
          return { entries }
        }
      }
    ]
  }, [workspaceId])

  const search = useCallback(
    (query: string) => searchMentionProviders(providers, query),
    [providers]
  )

  const open = useCallback(
    (item: MentionItem) => {
      if (item.kind === 'skill') {
        openSettingsTab('skills')
        return
      }
      const path = item.id
      if (!panelKey || !workspaceId || !path) return
      if (openWorkspaceFileWithPlugin(path, workspaceId, { panelKey })) return
      showSideTabOf(panelKey, 'files')
      requestOpenWorkspaceFile(panelKey, workspaceId, path)
    },
    [panelKey, workspaceId, showSideTabOf, openSettingsTab]
  )

  return { search, open, providers }
}

/** 兼容旧调用名：等价于 `useMentions`（文件只是其中一个 provider）。 */
export const useFileMentions = useMentions

/**
 * `@` 浮层里的文件列表（渲染在 Composer 的玻璃 Popover 里）。
 *
 * ⚠️ 行是 `onMouseDown: preventDefault` + `onClick`：不拦 mousedown 的话，点下去的一瞬间
 * 输入框先失焦，Composer 那边「失焦即收起浮层」的守卫会把列表摘掉，点击落到空处。
 */
export function FileMentionList({
  result,
  filter,
  onFilter,
  pending,
  onRetry,
  activeIndex,
  onPick,
  onHover
}: {
  /** null 请求失败。 */
  result: MentionSearchResult | null | undefined
  filter?: MentionKind
  onFilter: (kind: MentionKind) => void
  pending: boolean
  onRetry: () => void
  activeIndex: number
  onPick: (item: MentionItem) => void
  onHover: (index: number) => void
}) {
  const t = useT()
  const listRef = useRef<HTMLDivElement>(null)
  const hits = result?.entries
  /**
   * 键盘选择要**跟着滚**：列表比浮层高时，↑↓ 走到看不见的那几行光标就"消失"了
   * （用户报过）。这里手动改滚动容器的 `scrollTop`，而不是 `scrollIntoView` ——
   * 后者会连带滚动外层页面（浮层是 Portal 到 body 的）。
   */
  useEffect(() => {
    const list = listRef.current
    const item = list?.children[activeIndex] as HTMLElement | undefined
    if (!list || !item || !hits?.[activeIndex]) return
    const top = item.offsetTop
    const bottom = top + item.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight
    }
  }, [activeIndex, hits])
  const labels = { file: t('文件'), dir: t('文件夹'), skill: t('技能') }
  const icons = { file: File, dir: Folder, skill: BookOpen }
  return <>
    {filter && (
      <button
        type="button"
        title={t('返回')}
        onMouseDown={event => event.preventDefault()}
        onClick={() => onFilter(filter)}
        className="flex min-h-7 shrink-0 items-center px-3 text-xs font-medium text-foreground hover:bg-foreground/5"
      >
        <span className="sr-only">{t('返回')}</span>
        {labels[filter]}
        <kbd aria-hidden="true" className="ml-auto hidden text-xs text-muted-foreground sm:block">Esc</kbd>
      </button>
    )}
    {result !== undefined && <div
      role="listbox"
      aria-label={t('选择要引用的内容')}
      ref={listRef}
      // `relative`：下面按 `offsetTop` 算滚动位置，它必须是滚动容器自己的偏移基准
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
    >
      {result === null ? (
        <button type="button" className="px-2 py-1.5 text-xs text-primary hover:underline"
          onMouseDown={(event) => event.preventDefault()} onClick={onRetry}>
          {t('搜索失败，点击重试')}
        </button>
      ) : (
        result.entries.map((item, index) => {
          const isDir = item.kind === 'dir'
          return (
            <button
              key={item.key}
              type="button"
              role="option"
              disabled={pending}
              aria-selected={index === activeIndex}
              onMouseEnter={() => onHover(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(item)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                index === activeIndex ? 'bg-foreground/10' : 'hover:bg-foreground/5'
              )}
            >
              {item.kind === 'skill'
                ? <BookOpen className="size-4 shrink-0 text-muted-foreground" />
                : <FileTypeIcon name={item.label} kind={item.kind} />}
              <span className="max-w-[14rem] shrink-0 truncate text-sm text-foreground">
                {item.label}
                {isDir && <span className="text-muted-foreground">/</span>}
              </span>
              {item.description && (
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {item.description}
                </span>
              )}
            </button>
          )
        })
      )}
      {result?.truncated && hits && hits.length > 0 && (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {result.indexTruncated ? t('文件索引不完整，部分结果可能缺失。可输入完整路径查找。')
            : t('只显示了前 {count} 个匹配，再敲几个字缩小范围', { count: hits.length })}
        </p>
      )}
    </div>}
    {!filter && <div className={cn('mx-1 grid shrink-0 grid-cols-3 py-1 sm:grid-cols-1', result !== undefined && 'border-t border-border')}>
      {mentionKinds.map((kind, offset) => {
        const Icon = icons[kind]
        const index = (hits?.length ?? 0) + offset
        return (
          <button
            key={kind}
            type="button"
            onMouseDown={event => event.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => onFilter(kind)}
            className={cn(
              'flex min-h-8 w-full items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 text-sm pointer-coarse:min-h-9 sm:justify-start sm:gap-2 sm:px-2',
              'text-foreground',
              index === activeIndex ? 'bg-foreground/10' : 'hover:bg-foreground/5'
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            {labels[kind]}
            <ChevronRight aria-hidden="true" className="ml-auto hidden size-4 text-muted-foreground sm:block" />
          </button>
        )
      })}
    </div>}
  </>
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
 * 没有宿主通道（容器工作台的片段渲染、终端助手）时**退回纯文字** —— 一个点了没反应
 * 的按钮比不可点更糟。
 */
/** 消息里的技能点名：图标 + 技能名；有宿主上下文时点击打开设置 → 技能。 */
export function SkillMentionChip({
  id,
  label,
  source
}: {
  id: string
  label?: string
  source?: string
}) {
  const t = useT()
  const appContext = useContext(AppContext)
  const name = label || id
  const openable = !!appContext?.openSettingsTab
  const content = (
    <>
      <span className="mr-0.5 inline-block align-[-0.125em]" aria-hidden="true">
        <BookOpen className="size-[1em]" />
      </span>
      {name}
    </>
  )
  if (!openable) {
    return (
      <span className="inline whitespace-normal break-all text-primary" title={source ?? name}>
        {content}
      </span>
    )
  }
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={() => appContext?.openSettingsTab('skills')}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          appContext?.openSettingsTab('skills')
        }
      }}
      title={t('打开技能设置：{name}', { name })}
      className="mx-0.5 inline cursor-pointer whitespace-normal break-all rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
    >
      {content}
    </span>
  )
}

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
  const kind = props.kind
  const source = typeof props.source === 'string' ? props.source : undefined
  if (kind === 'skill') {
    const id = typeof props.id === 'string' ? props.id : ''
    const label = typeof props.label === 'string' ? props.label : id
    if (!id) return <>{source ?? null}</>
    return <SkillMentionChip id={id} label={label} source={source} />
  }
  const path = typeof props.path === 'string' ? props.path : ''
  const fileKind = kind === 'dir' ? 'dir' : 'file'
  if (!path) return <>{source ?? null}</>
  return <FileMentionChip path={path} source={source} kind={fileKind} />
}
