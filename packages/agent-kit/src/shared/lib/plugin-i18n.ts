/**
 * 插件多语言纯函数：命名空间按插件自身隔离，宿主字典不参与任何一步。
 *
 * 两套用法：
 * - `createPluginTranslator(messages, language)`：插件界面文案（`ctx.i18n.t`），词典来自
 *   插件前端 bundle 导出的 `messages`（源码 `locales/*.ts`），缺英文回落中文、再缺回落 key；
 * - `localizePluginText(i18n, language, key, fallback)` / `localizePluginSettings(...)`：
 *   宿主 UI 展示插件清单静态文案（`plugin.json` 的 `i18n` 词典，点路径键），缺翻译回落清单原字段。
 *
 * 纯模块、零重依赖（不 import `@fizz/i18n`）：测试与轻量入口可直接引用。
 */
import type { PluginDataTransferDeclaration } from '@fizz/plugin/plugin-data'

export type PluginClientLanguage = 'zh' | 'en'

/** 插件自己的词典：按语言分桶，key 只要求插件内部唯一 */
export type PluginMessages = Partial<Record<PluginClientLanguage, Record<string, string>>>

/** 插件的多语言上下文（`ctx.i18n`；插件前端与工具渲染扩展共用） */
export interface PluginClientI18n {
  language: PluginClientLanguage
  t: (key: string, vars?: Record<string, string | number>) => string
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match
  )
}

/**
 * 生成插件界面翻译函数：`messages[language][key] ?? messages.zh[key] ?? key`。
 * 绝不查宿主字典，也不看其他插件的词条。
 */
export function createPluginTranslator(
  messages: PluginMessages | undefined,
  language: PluginClientLanguage
): (key: string, vars?: Record<string, string | number>) => string {
  const dict = messages?.[language]
  const fallback = messages?.zh
  return (key, vars) => {
    const template = dict?.[key] ?? fallback?.[key] ?? key
    return interpolate(template, vars)
  }
}

/**
 * 取插件清单静态文案：`i18n[language][key] ?? i18n.zh[key] ?? fallback ?? ''`。
 * 与插件界面翻译不同，查不到时返回空串（调用方常把它当可选展示字段），不把 key 暴露到界面上。
 */
export function localizePluginText(
  i18n: PluginMessages | undefined,
  language: PluginClientLanguage,
  key: string,
  fallback?: string
): string {
  return i18n?.[language]?.[key] ?? i18n?.zh?.[key] ?? fallback ?? ''
}

/** 设置项里会被宿主直接渲染的文案字段（结构兼容 `UiSettingItem` / `PluginSettingView`） */
export interface LocalizablePluginSetting {
  id: string
  title: string
  description?: string
  section?: string
  actionLabel?: string
  options?: Array<{ label: string; value: string }>
}

/**
 * 本地化一组设置项：返回克隆后的数组（`title` / `description` / `section` / `actionLabel` /
 * `options[].label` 按 `settings.<id>.*` 点路径取译文，缺省回落原字段）。
 * 没有词典时原样返回同一引用，避免无谓重渲染。
 */
export function localizePluginSettings<T extends LocalizablePluginSetting>(
  settings: T[],
  i18n: PluginMessages | undefined,
  language: PluginClientLanguage
): T[] {
  if (!i18n) return settings
  return settings.map((item) => {
    const prefix = `settings.${item.id}`
    const title = localizePluginText(i18n, language, `${prefix}.title`, item.title)
    const description = item.description
      ? localizePluginText(i18n, language, `${prefix}.description`, item.description)
      : undefined
    const section = item.section
      ? localizePluginText(i18n, language, `${prefix}.section`, item.section)
      : undefined
    const actionLabel = item.actionLabel
      ? localizePluginText(i18n, language, `${prefix}.actionLabel`, item.actionLabel)
      : undefined
    const options = item.options?.map((option) => ({
      ...option,
      label: localizePluginText(i18n, language, `${prefix}.options.${option.value}`, option.label)
    }))
    return {
      ...item,
      title,
      ...(description !== undefined ? { description } : {}),
      ...(section !== undefined ? { section } : {}),
      ...(actionLabel !== undefined ? { actionLabel } : {}),
      ...(options !== undefined ? { options } : {})
    }
  })
}


/**
 * 本地化插件声明的数据集标题 / 说明：按 `dataTransfer.<id>.title` / `.description`
 * 取译文，缺省回落清单原字段（空说明回落空串）。
 */
export function localizePluginDataTransfer(
  declarations: readonly PluginDataTransferDeclaration[],
  i18n: PluginMessages | undefined,
  language: PluginClientLanguage
): PluginDataTransferDeclaration[] {
  if (!i18n) return [...declarations]
  return declarations.map((item) => {
    const prefix = `dataTransfer.${item.id}`
    const title = localizePluginText(i18n, language, `${prefix}.title`, item.title)
    const description = localizePluginText(i18n, language, `${prefix}.description`, item.description ?? '')
    return {
      ...item,
      title,
      ...(description ? { description } : {})
    }
  })
}
