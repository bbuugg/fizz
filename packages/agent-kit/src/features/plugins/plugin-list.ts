/**
 * 「插件」侧栏的列表模型：界面清单（`PluginSurfaceView[]`）→ 一个插件一行。
 *
 * 抽成纯函数是**为了能测**：默认面取 `order` 最小的 `view`，写错了的表现是「点了没反应」
 * 或者「打开错的面」，在界面上很难一眼看出来。渲染在 `PluginsSidebar.tsx`，判定全在这里。
 */
import type { PluginSurfaceView } from '@fizz/contracts/agent-api'
import { localizePluginText, type PluginClientLanguage } from '@fizz/agent-kit/shared/lib/plugin-i18n'

/** 列表里的一行 = 一个插件 */
export interface PluginListEntry {
  pluginId: string
  /** 插件名（清单里的 `name`，服务端原样带回） */
  name: string
  /** 插件图标（清单 `icon`）；没有就回退 Puzzle */
  icon?: string
  /** 插件说明（清单 `description`）；没写就不渲染第二行 */
  description?: string
  /** 插件版本（清单 `version` 原文） */
  version?: string
  /** 点这一行打开的面 */
  target: PluginSurfaceView
  /** 排序用：插件里最小的那个 `order`（没写 = Infinity，保持原序） */
  rank: number
  /** 安装时间（毫秒）；新装的排在前面，缺省时退回按 `rank` 排 */
  installedAt?: number
}

/** 新安装的排前面；同一时间（或服务端没给时间）再按面的 `order` 升序 */
function byInstallTimeThenRank(a: PluginListEntry, b: PluginListEntry): number {
  const aTime = a.installedAt ?? 0
  const bTime = b.installedAt ?? 0
  if (aTime !== bTime) return bTime - aTime
  return a.rank - b.rank
}

/**
 * 同一种面里 `order` 最小的那个（没写 order 的排在最后）。
 *
 * 不能拿数组里第一个：清单顺序是服务端排的，纯函数别依赖调用方已经排好。
 */
function lowest(
  list: PluginSurfaceView[],
  kind: PluginSurfaceView['kind']
): PluginSurfaceView | undefined {
  return list
    .filter((s) => s.kind === kind)
    .reduce<PluginSurfaceView | undefined>((best, s) => {
      if (!best) return s
      return (s.order ?? Number.POSITIVE_INFINITY) < (best.order ?? Number.POSITIVE_INFINITY)
        ? s
        : best
    }, undefined)
}

/**
 * 界面清单 → 插件列表（一个插件一行）。
 *
 * 「点开谁」：`order` 最小的 `view` 面。
 */
export function pluginListOf(
  surfaces: PluginSurfaceView[],
  language: PluginClientLanguage = 'zh'
): PluginListEntry[] {
  const groups = new Map<string, PluginSurfaceView[]>()
  // `sidebar` / `sidePanel` / `composer` / `subpage` 面都不是主区域默认页，不出现在「插件」列表里。
  // `subpage` 是 `ctx.openView` 带参打开的子页（如模拟器的游戏页要 `gameId`）：缺参直接打开会报错，
  // 所以有活动栏入口的插件（只有 sidebar 面 + subpage 子页）不会出现在桌面插件列表，入口就是活动栏图标。
  for (const surface of surfaces) {
    if (surface.placement && surface.placement !== 'tab') continue
    const list = groups.get(surface.pluginId)
    if (list) list.push(surface)
    else groups.set(surface.pluginId, [surface])
  }

  const entries: PluginListEntry[] = []
  for (const [pluginId, list] of groups) {
    const target = lowest(list, 'view')
    if (!target) continue

    const rank = list.reduce(
      (min, s) => Math.min(min, s.order ?? Number.POSITIVE_INFINITY),
      Number.POSITIVE_INFINITY
    )
    // 图标 / 说明 / 版本取「任一面上带的那份」：服务端在每个面上都塞了同一份，取第一个即可
    const icon = list.find((s) => s.pluginIcon)?.pluginIcon
    const rawDescription = list.find((s) => s.pluginDescription)?.pluginDescription
    const i18n = list.find((s) => s.pluginI18n)?.pluginI18n
    const description = rawDescription !== undefined || i18n
      ? localizePluginText(i18n, language, 'description', rawDescription) || undefined
      : undefined
    const version = list.find((s) => s.pluginVersion)?.pluginVersion
    const installedAt = list.find((s) => s.pluginInstalledAt !== undefined)?.pluginInstalledAt
    entries.push({
      pluginId,
      name: localizePluginText(i18n, language, 'name', target.pluginName || pluginId),
      ...(icon ? { icon } : {}),
      ...(description ? { description } : {}),
      ...(version ? { version } : {}),
      target: {
        ...target,
        title: localizePluginText(i18n, language, `surface.${target.id}.title`, target.title)
      },
      rank,
      ...(installedAt !== undefined ? { installedAt } : {})
    })
  }

  // 新安装的排前面；同一时间 / 缺安装时间时按 rank 升序，稳定排序保持服务端给的顺序
  return entries.sort(byInstallTimeThenRank)
}

/**
 * 手机端「插件中心」入口列表（与桌面 `pluginListOf` 分开，桌面列表口径不变）。
 *
 * 手机没有活动栏，`client.activity` 的图标入口也不能靠活动栏点出来，所以这里必须收编
 * `client.activity` 对应的面。默认面优先级：
 * 1. `pluginActivity.surfaceId` 指定的那一面（如 `api-client` 的 `sidebar` 面、`redis` 的 `connections`）；
 *    注意不能落到普通 `tab` 面（如 `api-client` 的 `request` 面是给 `ctx.openView` 传参开子页用的，
 *    没参数直接打开是错页；这类子页在清单里标 `placement: 'subpage'`，桌面/手机都不会选中它）。
 * 2. 清单里带 `pluginActivity` 为空但插件仍有 `placement: 'sidebar'` 的面（例如桌面把活动图标
 *    加进了 `hiddenActivities`：手机端本就没有活动图标，主界面仍是那个侧栏面）。
 * 3. 非 `sidebar` / 非 `subpage` 的 `tab` 面中 `order` 最小者（普通插件，同桌面口径）。
 */
export function mobilePluginListOf(
  surfaces: PluginSurfaceView[],
  language: PluginClientLanguage = 'zh'
): PluginListEntry[] {
  const groups = new Map<string, PluginSurfaceView[]>()
  for (const surface of surfaces) {
    if (surface.kind !== 'view') continue
    const list = groups.get(surface.pluginId)
    if (list) list.push(surface)
    else groups.set(surface.pluginId, [surface])
  }

  const entries: PluginListEntry[] = []
  for (const [pluginId, list] of groups) {
    const activitySurfaceId = list.find((s) => s.pluginActivity)?.pluginActivity?.surfaceId
    const byActivity = activitySurfaceId
      ? list.find((s) => s.id === activitySurfaceId)
      : undefined
    const sidebarSurfaces = list.filter((s) => s.placement === 'sidebar')
    const tabSurfaces = list.filter((s) => !s.placement || s.placement === 'tab')
    const target =
      byActivity ??
      lowest(sidebarSurfaces, 'view') ??
      lowest(tabSurfaces, 'view')
    if (!target) continue

    const icon = list.find((s) => s.pluginIcon)?.pluginIcon
    const rawDescription = list.find((s) => s.pluginDescription)?.pluginDescription
    const i18n = list.find((s) => s.pluginI18n)?.pluginI18n
    const description = rawDescription !== undefined || i18n
      ? localizePluginText(i18n, language, 'description', rawDescription) || undefined
      : undefined
    const version = list.find((s) => s.pluginVersion)?.pluginVersion
    const installedAt = list.find((s) => s.pluginInstalledAt !== undefined)?.pluginInstalledAt
    entries.push({
      pluginId,
      name: localizePluginText(i18n, language, 'name', target.pluginName || pluginId),
      ...(icon ? { icon } : {}),
      ...(description ? { description } : {}),
      ...(version ? { version } : {}),
      target: {
        ...target,
        title: localizePluginText(i18n, language, `surface.${target.id}.title`, target.title)
      },
      rank: target.order ?? Number.POSITIVE_INFINITY,
      ...(installedAt !== undefined ? { installedAt } : {})
    })
  }

  return entries.sort(byInstallTimeThenRank)
}
