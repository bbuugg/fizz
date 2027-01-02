/**
 * 设置 →「技能」标签页：**技能发现位置**（内置 + 额外目录）+ 服务端磁盘上扫到的技能
 * + 启用/停用 + **重新扫描**。技能内容在服务端（目录 + SKILL.md），这里只切配置。
 *
 * 技能是磁盘上的「目录 + SKILL.md」，用户可能在不关应用的情况下新装一个 —— 列表不会
 * 自己变，所以给一个「刷新」按钮（走 `app.reloadSkills()`，只重扫技能，不整表刷新）。
 *
 * 「额外发现目录」存在服务端的 `skillSettings.extraDirs`（**绝对路径**，指的是跑 Agent 那台
 * 机器上的目录），每次 GET 都重扫；加目录走 `useDirectoryPicker` —— 桌面端直接弹**系统
 * 目录框**（后端就跑在本进程里，两者指的是同一台机器），web 才退到让服务端列目录。
 *
 * 列表上方的搜索框**纯前端过滤**（名字 / 描述 / 来源 / 路径），不打服务端 —— 技能清单
 * 一次就全在手里，装了十几个以后靠它找比上下翻快。
 *
 * **点一行 → 弹窗预览 SKILL.md**：列表里只有 name / description（扫出来的投影），
 * 正文按需去服务端取（`app.readSkill`，只认扫出来的 id，见 `/api/skills/content`）。
 * 回包已经是**解析过的**（frontmatter 拆成 name / description，正文只留 Markdown）——
 * frontmatter 是元数据，直接平铺会变成「name: xxx description: …」一大段（用户报过）。
 * 正文交给 `MessageResponse`（与对话正文同一套 Streamdown 渲染）做 Markdown 预览。
 *
 * 弹窗里那颗「打开目录」只在宿主有本机文件系统时出现（desktop；web 没有本机，
 * 给一个必然失败的按钮没有意义，见 `AgentHost.openPath`）。
 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Eye, Folder, FolderOpen, FolderPlus, RotateCw, Search, X } from 'lucide-react'
import { Badge } from '@fizz/ui/badge'
import { Switch } from '@fizz/ui/switch'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow
} from '@fizz/ui/settings-navigation'
import {
  SettingsInlineSubpageHeader,
  useSettingsNavigation
} from '@fizz/agent-kit/features/settings/navigation'
import type { SkillDocResult, SkillInfo } from '@fizz/skills'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { MessageResponse } from '@fizz/agent-kit/shared/ai-elements/message'
import { useDirectoryPicker } from '@fizz/agent-kit/shared/hooks/use-directory-picker'
import { errorMessage } from '@fizz/agent-kit/shared/lib/stores/shared'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'

/** 来源标签：内置那份随产品分发，其余来源直接用枚举名（与既有展示一致） */
const SOURCE_LABEL: Record<string, string> = { builtin: '内置' }

export function SkillsTab({
  app,
  subpage,
  params
}: {
  app: AgentApp
  subpage?: string
  params?: Record<string, string>
}) {
  const tr = useT()
  /** 重新扫描中（防重复点击；扫描是同步打服务端，很快） */
  const [refreshing, setRefreshing] = useState(false)
  /** 技能列表的搜索词（纯前端过滤，不打服务端） */
  const [keyword, setKeyword] = useState('')
  /** 根页 → 发现位置 / 已安装列表 → 单个技能详情（SKILL.md）。 */
  const view = subpage === 'locations' || subpage === 'detail'
    ? subpage
    : 'root'
  const detailSkillId = view === 'detail' ? (params?.skillId ?? null) : null
  const { openSubpage, back } = useSettingsNavigation()
  /**
   * 详情页的 SKILL.md 正文：详情是独立栈页（每次进入新建实例），挂载后按 skillId 现拉。
   * `doc === null` = 还在读，`error` 单独存。
   */
  const [previewDoc, setPreviewDoc] = useState<{
    id: string
    doc: SkillDocResult | null
    error: string | null
  } | null>(null)
  const readSkillRef = useRef(app.readSkill)
  readSkillRef.current = app.readSkill
  useEffect(() => {
    if (!detailSkillId) return
    let alive = true
    setPreviewDoc({ id: detailSkillId, doc: null, error: null })
    void readSkillRef.current(detailSkillId).then(
      (doc) => {
        if (alive) setPreviewDoc({ id: detailSkillId, doc, error: null })
      },
      (err) => {
        if (alive) setPreviewDoc({ id: detailSkillId, doc: null, error: errorMessage(err) })
      }
    )
    return () => {
      alive = false
    }
  }, [detailSkillId])

  /**
   * 选一个额外发现目录。桌面端弹系统目录框、web 用内置的服务端目录浏览器
   * （见 `useDirectoryPicker`）—— 技能目录是**服务端**上的路径，两条路都指向同一台机器。
   */
  const { pick, node: dirPicker } = useDirectoryPicker(
    app,
    tr('这里列的是服务端上的目录（技能就在那台机器上）。选中的目录会加进「额外发现目录」。')
  )

  const refresh = (): void => {
    setRefreshing(true)
    void app.reloadSkills().finally(() => setRefreshing(false))
  }

  /** 打开一行 → 压入技能详情子页，由详情页自己按 id 拉 SKILL.md。 */
  const openPreview = (skill: SkillInfo): void => {
    openSubpage('detail', { title: skill.name, params: { skillId: skill.id } })
  }

  /**
   * 在系统文件管理器里打开技能目录（只有 desktop 宿主有本机文件系统）。
   * 弹窗里那颗按钮只在 `host.openPath` 存在时渲染，这里的兜底只是给类型收口。
   */
  const openSkillDir = (dir: string): void => {
    const host = getAgentHostOrNull()
    if (!host?.openPath) return
    void host.openPath(dir).then((result) => {
      if (!result.ok) toast.error(tr('打开目录失败：{error}', { error: result.error ?? dir }))
    })
  }
  /** 宿主能不能打开本机目录（web 端没有本机概念，别给必然失败的按钮） */
  const canOpenDir = !!getAgentHostOrNull()?.openPath

  const extraDirs = app.skills?.settings.extraDirs ?? []
  const roots = app.skills?.roots ?? []
  const skills = app.skills?.skills ?? []
  const kw = keyword.trim().toLowerCase()
  // 名字 / 描述 / 路径都能命中：装多了以后用户多半记得的是描述或那个目录名
  const shown = kw
    ? skills.filter((s) =>
        [s.name, s.description, s.source, s.file].some((v) => v.toLowerCase().includes(kw))
      )
    : skills

  /** 加一个额外发现目录（已存在的不重复加；写入是全量清单） */
  const addDir = (raw: string): void => {
    const dir = raw.trim()
    if (!dir || extraDirs.includes(dir)) return
    void app.setSkillDirs([...extraDirs, dir])
  }

  /** 打开选目录入口，选完就加（取消 → `null`，什么都不做） */
  const pickDir = (): void => {
    void pick().then((dir) => {
      if (dir) addDir(dir)
    })
  }

  /** 移除一个额外发现目录（内置位置不在 extraDirs 里，删不掉） */
  const removeDir = (dir: string): void => {
    void app.setSkillDirs(extraDirs.filter((x) => x !== dir))
  }

  if (view === 'root') {
    return (
      <SettingsPage>
        <SettingsGroup
          title={tr('技能')}
          footer={tr('技能是包含 SKILL.md 的目录；新装技能后点刷新重新扫描。')}
        >
          <SettingsRow
            title={tr('技能发现位置')}
            description={tr('内置位置与额外目录')}
            value={tr('{count} 个位置', { count: roots.length })}
            onClick={() => openSubpage('locations', { title: tr('技能发现位置') })}
          />
        </SettingsGroup>
        <SettingsGroup title={tr('已安装技能')}>
          {skills.length > 0 && (
            <div className="flex items-center gap-2 px-3.5 pt-3">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  variant="muted"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder={tr('搜索技能（名字 / 描述 / 路径）…')}
                  aria-label={tr('搜索技能')}
                  className="h-8 pl-7 text-xs"
                />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                {kw ? `${shown.length}/${skills.length}` : tr('{count} 个', { count: skills.length })}
              </span>
            </div>
          )}

          {shown.map((skill) => {
            const enabled = !(app.skills?.settings.disabled ?? []).includes(skill.id)
            return (
              <div
                key={skill.id}
                className="group flex items-center gap-2 px-3.5 py-2.5"
              >
                {/* 整块内容是一个按钮：点开弹窗看 SKILL.md；行尾 switch 负责启用 / 停用 */}
                <button
                  type="button"
                  aria-label={tr('查看技能 {name} 的内容', { name: skill.name })}
                  title={tr('查看 SKILL.md 内容')}
                  onClick={() => openPreview(skill)}
                  className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm">{skill.name}</span>
                    <Badge variant="outline" className="h-5 px-1.5 text-[0.625rem]">
                      {tr(SOURCE_LABEL[skill.source] ?? skill.source)}
                    </Badge>
                  </div>
                  <div className="line-clamp-2 text-xs leading-4 text-muted-foreground">
                    {skill.description}
                  </div>
                  <div className="truncate text-[0.625rem] text-muted-foreground" title={skill.file}>
                    {skill.file}
                  </div>
                </button>
                {/* 悬停提示「这行能点」：没有图标时整行看着像静态文本 */}
                <Eye className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                <Switch
                  className="shrink-0"
                  aria-label={enabled ? tr('停用技能 {name}', { name: skill.name }) : tr('启用技能 {name}', { name: skill.name })}
                  checked={enabled}
                  onCheckedChange={(next) => void app.toggleSkill(skill.id, next)}
                />
              </div>
            )
          })}
          {skills.length === 0 && (
            <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">
              {tr('没扫到技能。在任一位置放入')} {tr('<目录>')}/SKILL.md {tr('后点「刷新」。')}
            </p>
          )}
          {skills.length > 0 && shown.length === 0 && (
            <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">
              {tr('没有匹配「{keyword}」的技能。', { keyword: keyword.trim() })}
            </p>
          )}
        </SettingsGroup>
      </SettingsPage>
    )
  }

  if (view === 'detail') {
    const detailSkill = detailSkillId ? skills.find((skill) => skill.id === detailSkillId) : undefined
    const detailDoc = previewDoc?.id === detailSkillId ? previewDoc : null
    const title = detailDoc?.doc?.name ?? detailSkill?.name ?? tr('技能详情')
    return (
      <SettingsPage>
        <SettingsInlineSubpageHeader
          title={title}
          backLabel={tr('返回技能列表')}
        />
        <SettingsGroup>
          <SettingsRow
            title={tr('技能文件')}
            description={detailSkill?.file}
            trailing={detailSkill && canOpenDir ? (
              <button
                type="button"
                title={tr('在文件管理器中打开技能所在目录')}
                aria-label={tr('在文件管理器中打开技能所在目录')}
                onClick={() => openSkillDir(detailSkill.dir)}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-border/60 px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <FolderOpen className="size-3" />
                {tr('打开目录')}
              </button>
            ) : undefined}
          />
        </SettingsGroup>
        <div className="rounded-xl border border-border/60 px-3 py-2">
          {!detailSkill ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              {tr('这条技能已不存在')}
            </p>
          ) : detailDoc?.error ? (
            <p className="py-6 text-center text-xs text-muted-foreground">{detailDoc.error}</p>
          ) : !detailDoc?.doc ? (
            <p className="py-6 text-center text-xs text-muted-foreground">{tr('读取中…')}</p>
          ) : (
            <>
              {detailDoc.doc.description ? (
                <p className="mb-2 whitespace-pre-line border-b border-border/60 pb-2 text-xs leading-relaxed text-muted-foreground">
                  {detailDoc.doc.description}
                </p>
              ) : null}
              <MessageResponse>{detailDoc.doc.body}</MessageResponse>
            </>
          )}
        </div>
      </SettingsPage>
    )
  }

  return (
    <SettingsPage>
      <SettingsInlineSubpageHeader
        title={tr('技能发现位置')}
        backLabel={tr('返回技能设置')}
      />
      {view === 'locations' && (
      <SettingsGroup
        title={(
          <span className="flex items-center justify-between gap-2">
            <span>{tr('技能发现位置')}</span>
            <span className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={tr('刷新')}
                title={tr('重新扫描磁盘上的技能目录（新装的技能点这里）')}
                disabled={refreshing}
                onClick={refresh}
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <RotateCw className={cn('size-3.5', refreshing && 'animate-spin')} />
              </button>
              <button
                type="button"
                aria-label={tr('添加目录')}
                title={tr('添加一个额外的技能发现目录（服务端上的绝对路径）')}
                onClick={pickDir}
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <FolderPlus className="size-3.5" />
              </button>
            </span>
          </span>
        )}
        description={(
          <span>
            {tr('这些目录下的')} {tr('<名字>')}/SKILL.md {tr('会被扫到')}
          </span>
        )}
      >
        <div>
          {roots.map((root) => (
            <div
              key={`${root.source}:${root.dir}`}
              className="flex min-h-12 items-center gap-3 px-3.5 py-2.5"
            >
              <Folder className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs text-foreground" title={root.dir}>
                  {root.dir}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
                  <Badge variant="outline" className="h-4 shrink-0 px-1.5 text-[0.625rem]">
                    {tr(SOURCE_LABEL[root.source] ?? root.source)}
                  </Badge>
                  <span>{root.exists ? tr('{count} 个', { count: root.count }) : tr('目录不存在')}</span>
                </div>
              </div>
              {root.source === 'custom' && (
                <button
                  type="button"
                  aria-label={tr('移除发现目录 {dir}', { dir: root.dir })}
                  title={tr('移除这个额外目录')}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={() => removeDir(root.dir)}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          ))}
          {roots.length === 0 && (
            <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">
              {tr('还没有技能发现位置')}
            </p>
          )}
        </div>
      </SettingsGroup>
      )}
      {dirPicker}
    </SettingsPage>
  )
}
