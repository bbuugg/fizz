/**
 * 界面语言服务（`ctx.locale`）：把「用户当前选的是中文还是英文」交给插件。
 *
 * ## 为什么需要它
 *
 * 插件生成的提示词段落（如项目规则文档的说明文字、注入内容的引导语）要跟界面语言走。
 * 但插件**不能 import `@fizz/i18n`**：插件目录是 jiti 现场跑的独立源码，打包后 workspace
 * 包解析不到（与 `@fizz/plugin` 同一条限制）。语言又是个模块级全局（`setLanguage`），
 * 插件侧拿不到，只能由宿主交过来。
 *
 * 提供时机：`runAgent` 建 turn context 时 set；设置页 inspect、长驻 context 不提供 ——
 * 想用它的插件请写 `ctx.inject(['locale'], …)`，别放进顶层 `inject`。
 */
import { Service } from '../service'
import { currentPluginCallContext } from '../call-context'
import type { Context } from '../context'

/** 与 `@fizz/i18n` 的 `AppLanguage` 同值域（这里不 import，保持本包零依赖） */
export type PluginLanguage = 'zh' | 'en'

export class LocaleService extends Service {
  constructor(
    ctx: Context,
    /**
     * 固定语言或读取宿主当前语言的 getter（长驻 runtime 传 getter，后台任务 / 启动钩子
     * 这类没有调用期上下文的场景才能拿到最新界面语言）；缺省按调用期上下文现读，再回落 `zh`。
     */
    private readonly fixed?: PluginLanguage | (() => PluginLanguage)
  ) {
    super(ctx)
  }

  /** 当前界面语言（中文为源语言） */
  get language(): PluginLanguage {
    const fixed = typeof this.fixed === 'function' ? this.fixed() : this.fixed
    return fixed ?? currentPluginCallContext()?.language ?? 'zh'
  }

  get name(): string {
    return 'locale'
  }
}
