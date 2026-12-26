/**
 * 服务端插件多语言服务（`ctx.i18n`）：命名空间按插件自身隔离的词典查询。
 *
 * 词典来源与前端半一致，都是插件目录里的 `locales/*.ts`：插件在 `apply()` 里
 * `ctx.i18n.provide({ zh, en })` 登记一次（前端则在 `client.tsx` 导出 `messages`，
 * 由宿主 `PluginClientSurface` 按 pluginId 注入 `ctx.i18n`）。宿主词典不参与查询，
 * 插件之间也互相看不到词条。
 *
 * 语言优先级：调用期上下文（ALS，工具 / RPC / 钩子）→ 同 context 的 `ctx.locale`
 * （长驻 runtime 注入的宿主当前语言 getter）→ 构造时兜底 → `zh`。
 * 最后两级保证后台定时任务 / 启动钩子这类没有调用期上下文的场景也能拿到正确语言。
 */
import { Service } from '../service'
import { currentPluginCallContext } from '../call-context'
import type { Context } from '../context'
import type { PluginLanguage } from './locale'

/** 插件自己的词典（缺英文回落中文，与宿主同一口径） */
export type PluginMessages = Partial<Record<PluginLanguage, Record<string, string>>>

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match
  )
}

export class I18nService extends Service {
  private messages?: PluginMessages

  constructor(
    ctx: Context,
    /** 可选兜底语言（测试 / 无 locale 服务的宿主）；缺省按 locale 服务或 `zh` */
    private readonly fallbackLanguage?: () => PluginLanguage
  ) {
    super(ctx)
  }

  /** 插件在 apply 里登记自己的多语言词典（与前端 `locales/*.ts` 同一份） */
  provide(messages: PluginMessages): void {
    this.messages = messages
  }

  /** 当前界面语言 */
  get language(): PluginLanguage {
    const fromCall = currentPluginCallContext()?.language
    if (fromCall) return fromCall
    if (this.ctx.has('locale')) return this.ctx.locale.language
    return this.fallbackLanguage?.() ?? 'zh'
  }

  /**
   * 取本插件词典里的文案：`dict[language][key] ?? dict.zh[key] ?? key`，支持 `{name}` 插值。
   * 查不到时不回落到宿主字典（命名空间隔离）。
   */
  t(key: string, vars?: Record<string, string | number>): string {
    const lang = this.language
    const template = this.messages?.[lang]?.[key] ?? this.messages?.zh?.[key] ?? key
    return interpolate(template, vars)
  }

  get name(): string {
    return 'i18n'
  }
}
