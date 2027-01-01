/**
 * 插件标签的纯函数：读取清单里的 `tags`、按标签把插件分组。
 *
 * 标签是清单静态声明（`plugin.json` 的 `tags`），不依赖插件运行时；分组只在前端做。
 * 一个插件可以有多个标签，按标签分组时它会同时出现在每个所属标签的分组里；
 * 没有任何标签的插件归到末尾的「未分组」（`tag: null`）。
 *
 * 两种数据形状：已安装插件把清单挂在 `manifest.tags` 下，插件库条目（`PluginCatalogItem`）
 * 则直接把清单标签摊平在顶层 `tags`。
 */
export interface TaggedPlugin {
  manifest?: { tags?: unknown }
  tags?: unknown
}

/** 取插件清单里合法的标签列表（防御旧数据 / 手写异常值） */
export function pluginTagsOf(plugin: TaggedPlugin): string[] {
  const raw = plugin.manifest?.tags ?? plugin.tags
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const tag = item.trim()
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out
}

export interface PluginTagGroup<T extends TaggedPlugin> {
  /** `null` = 未分组 */
  tag: string | null
  plugins: T[]
}

/** 按标签分组：标签组按名称排序，未分组固定排在最后 */
export function groupPluginsByTag<T extends TaggedPlugin>(
  plugins: readonly T[]
): Array<PluginTagGroup<T>> {
  const byTag = new Map<string, T[]>()
  const untagged: T[] = []
  for (const plugin of plugins) {
    const tags = pluginTagsOf(plugin)
    if (tags.length === 0) {
      untagged.push(plugin)
      continue
    }
    for (const tag of tags) {
      const list = byTag.get(tag)
      if (list) list.push(plugin)
      else byTag.set(tag, [plugin])
    }
  }
  const groups: Array<PluginTagGroup<T>> = [...byTag.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((tag) => ({ tag, plugins: byTag.get(tag)! }))
  if (untagged.length > 0) groups.push({ tag: null, plugins: untagged })
  return groups
}
