"use client";

/**
 * 插件侧栏 = **插件列表**（活动栏那颗「插件」对应的内容）。
 *
 * 所有插件共用这一份侧栏：每行一个插件，点一行就在 `PanelView` 里开出它的标签页。
 * 插件**不占**图标栏、也没有自己的侧栏 —— 加一个插件不会改动 `activities.tsx`，
 * 用户也不必先记住「哪个图标是哪个插件」。
 *
 * 「点开谁」的判定在 `plugin-list.ts`（纯函数，有单测）；这里只管画和开标签。
 *
 * ## 行样式按 VS Code 的「扩展」列表来
 *
 * 一行 = **图标 / 名字 + 版本 / 说明**（左边一列图标，右边两行文字），而不是早先
 * 「16px 图标 + 一行插件名」：插件一多，光看名字根本分不清哪个是干什么的 ——
 * 说明就写在清单（`plugin.json` 的 `description`）里，服务端随面一起带下来
 * （`PluginSurfaceView.pluginDescription`），这里只负责显示。
 *
 * - 说明单行 `truncate` 截断，行高固定 16px；完整文案走 `title`，鼠标停一下能看全。
 * - 名字字号与 AI Agent 侧栏会话名一致（`text-[0.84375rem] leading-5`），两行文字块
 *   总高 = 20（标题）+ 4（间距）+ 16（说明）= 40px，左侧图标同为 40px（`size-10`）正好对齐。
 * - 没写说明的插件**不留空占位**（只显示名字 + 版本），否则列表里全是空气行。
 * - 版本是 `text-[0.625rem]` 的灰色小字，跟名字**基线对齐**（`items-baseline`）：
 *   版本比名字短，居中对齐会让文字看起来高低不齐。
 *
 * props 故意声明得比 `ActivityPanelProps` **窄**：函数参数逆变，窄签名照样能挂到
 * `Activity.sidebar` 上（见 `shell/activities.tsx` 的说明）。
 */
import { useMemo, useState } from 'react'
import { Blocks, Puzzle } from 'lucide-react'
import { SearchField } from '@fizz/ui/search-field'
import { ActivitySidebar } from '@fizz/agent-kit/shared/components/activity-sidebar'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { openPluginTab, openSettingsTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { SidebarRowsSkeleton } from '@fizz/agent-kit/shared/components/SidebarGroups'
import { usePluginListLoading, usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { pluginListOf, type PluginListEntry } from '@fizz/agent-kit/features/plugins/plugin-list'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'

export function PluginsSidebar({
  app,
  width,
  mobileOpen,
  onMobileOpenChange
}: {
  app: AgentApp
  width: number
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const language = useLanguage()
  const surfaces = usePluginSurfaces(app)
  const loading = usePluginListLoading()
  const entries = useMemo(() => pluginListOf(surfaces, language), [surfaces, language])
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  const visible = keyword
    ? entries.filter(entry => [entry.name, entry.pluginId, entry.description].some(text => text?.toLowerCase().includes(keyword)))
    : entries

  const open = (entry: PluginListEntry): void => {
    const { target } = entry
    openPluginTab({
      pluginId: target.pluginId,
      surfaceId: target.id,
      label: target.title || entry.name,
      title: `${entry.name} · ${target.title}`
    })
    // 手机端：点完就收起抽屉，露出刚打开的标签页（桌面端 mobileOpen 恒为 false，不会命中）
    if (mobileOpen) onMobileOpenChange(false)
  }

  return (
    <ActivitySidebar width={width} mobileOpen={mobileOpen} onMobileOpenChange={onMobileOpenChange}>
      <div className="mb-1 flex h-9 shrink-0 items-center gap-1.5 px-2">
        <SearchField size="xs" className="min-w-0 flex-1 p-0">
          <input
            type="search"
            name="fizz-plugin-search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={t('搜索插件')}
            aria-label={t('搜索插件')}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            className="[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
          />
        </SearchField>
        <button
          type="button"
          aria-label={t('管理插件')}
          title={t('管理插件')}
          onClick={() => {
            openSettingsTab('plugins')
            if (mobileOpen) onMobileOpenChange(false)
          }}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8"
        >
          <Blocks aria-hidden className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
        </button>
      </div>
      <div aria-busy={loading} className="no-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto px-2 pb-1.5">
        {loading ? (
          <SidebarRowsSkeleton rows={5} variant="plugin" />
        ) : visible.length === 0 ? (
          <p role="status" className="wrap-anywhere px-2 py-6 text-center text-xs text-muted-foreground">
            {entries.length === 0
              ? t('还没有可用的插件。在「设置 → 插件」里启用后，它会出现在这里。')
              : t('没有匹配「{keyword}」的插件。', { keyword: query.trim() })}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {visible.map((entry) => (
              <li key={entry.pluginId}>
                <button
                  type="button"
                  onClick={() => open(entry)}
                  // 说明被截断时，悬停能看全（没说明就退回插件名）
                  title={entry.description ?? entry.name}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-primary-soft focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {/* 40px 图标位：与右侧「20px 标题 + 4px 间距 + 16px 说明」两行总高一致 */}
                  {entry.icon ? (
                    <img
                      src={entry.icon}
                      alt=""
                      aria-hidden
                      className="size-10 shrink-0 rounded-lg object-contain"
                    />
                  ) : (
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/40">
                      <Puzzle className="size-5 text-muted-foreground" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex h-5 items-baseline gap-1.5">
                      {/* 行内主标题用 text-foreground；灰色只有一档（不要叠半透明） */}
                      <span className="min-w-0 truncate text-[0.84375rem] font-medium leading-5 text-foreground">
                        {entry.name}
                      </span>
                      {entry.version ? (
                        <span className="shrink-0 text-[0.625rem] leading-4 tabular-nums text-muted-foreground">
                          v{entry.version}
                        </span>
                      ) : null}
                    </span>
                    {entry.description ? (
                      <span className="mt-1 block truncate text-[0.6875rem] leading-4 text-muted-foreground">
                        {entry.description}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ActivitySidebar>
  )
}
