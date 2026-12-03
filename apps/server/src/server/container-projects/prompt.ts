/**
 * 容器型项目的「插件提示词段」渲染（宿主侧）。
 *
 * 容器里**没有插件加载器**：它只吃一个 `systemPrompt` 字符串（见 `container-projects/turn.ts`
 * 的 `POST /runs`）。但内置插件「上下文注入」（`plugins/context-injection`）必须对容器项目同样
 * 生效 —— 用户的长期约定与项目 `AGENTS.md` 不该因为换了执行环境就消失。
 *
 * 做法与插件路由（`plugin-ui.ts` 的 `mountOnce`）同款：给一个**只含 prompt / workspace /
 * locale** 的临时 context，挂一次插件、`render()` 出正文，然后拆掉。插件段的求值时机因此
 * 与普通会话一致：**每轮现读**，改完 `AGENTS.md` 下一轮就生效。
 *
 * 只挂 `context-injection` 一个：其它插件的工具 / 界面能力在容器里没有落点（容器内工具白名单
 * 由运行时自己定），把它们挂进来只会得到一堆用不上的段落。
 */
import { createAppContext, LocaleService, PromptService, WorkspaceService } from '@fizz/plugin'
import type { PluginDescriptor } from '@fizz/plugin'
import { loadPluginModule } from '@fizz/plugin/loader'
import { withRuntimeConfig } from '../plugin-roots'
import { domain } from '../state'

/** 提供「上下文注入」的插件 id（内置，随产品分发） */
const CONTEXT_INJECTION_PLUGIN = 'context-injection'

/**
 * 渲染一轮容器对话要追加在基础提示词后面的插件段落；没有可用的插件 / 正文为空时返回 ''。
 *
 * 失败按「没有插件段落」处理：这些内容只是补充说明，不该让整轮对话起不来。
 */
export async function renderContextInjectionPrompt(opts: {
  /** 本工作区已发现的插件（调用方已经为别的用途扫过一次，别重复扫盘） */
  descriptors: readonly PluginDescriptor[]
  /** 项目目录**在宿主上**的路径（容器内是 `/workspace`，但读盘要在宿主做） */
  workspacePath: string
  workspaceName: string
}): Promise<string> {
  const descriptor = opts.descriptors.find(
    (item) => item.id === CONTEXT_INJECTION_PLUGIN && item.enabled
  )
  if (!descriptor) return ''

  const [withConfig] = withRuntimeConfig([{ ...descriptor }])
  const ctx = createAppContext('container-prompt')
  try {
    const prompt = new PromptService(ctx)
    ctx.set('prompt', prompt)
    ctx.set(
      'workspace',
      new WorkspaceService(ctx, { path: opts.workspacePath, name: opts.workspaceName })
    )
    // 界面语言：插件段落的中英文案跟它走（插件不能 import `@fizz/i18n`）
    ctx.set('locale', new LocaleService(ctx, domain.getLanguage() === 'en' ? 'en' : 'zh'))
    const plugin = await loadPluginModule(descriptor.file)
    ctx.plugin(plugin, withConfig.config)
    return (await prompt.render()).trim()
  } catch (err) {
    console.warn('[container] 上下文注入渲染失败（本轮不带插件提示词）：', err)
    return ''
  } finally {
    await ctx.dispose().catch(() => undefined)
  }
}
