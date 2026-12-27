/**
 * 容器型项目的「插件提示词段」渲染（宿主侧）。
 *
 * 容器里**没有插件加载器**：它只吃一个 `systemPrompt` 字符串（见 `container-projects/turn.ts`
 * 的 `POST /runs`）。哪些插件的提示词段可以安全带进容器，由插件自己在 `plugin.json` 声明
 * `manifest.containerPrompt: true`（全部段）或段 id 数组（仅宿主负责的段），宿主不再按具体插件 id 特判。
 *
 * 渲染复用插件**全局唯一的 runtime**（`plugin-runtime.ts`），按调用期 `PluginCallContext`
 * 传入当前项目路径与界面语言；每轮现读 `runtime.prompt.render()`，改完 `AGENTS.md` 下一轮生效。
 * 单个插件渲染失败只跳过它自己，不影响其它插件段落与整轮对话。
 */
import { withPluginCallContext } from '@fizz/plugin'
import type { PluginDescriptor } from '@fizz/plugin'
import { getPluginRuntime } from '../plugin-runtime'
import { appLog } from '@fizz/workspace'
import { domain } from '../state'

/**
 * 渲染一轮容器对话要追加在基础提示词后面的插件段落；没有声明 / 正文为空时返回 ''。
 */
export async function renderContainerPluginPrompt(opts: {
  /** 本工作区已发现的插件（调用方已经为别的用途扫过一次，别重复扫盘） */
  descriptors: readonly PluginDescriptor[]
  /** 项目目录**在宿主上**的路径（容器内是 `/workspace`，但读盘要在宿主做） */
  workspacePath: string
  workspaceName: string
}): Promise<string> {
  const targets = opts.descriptors.filter(item => item.enabled && (item.manifest.containerPrompt === true || Array.isArray(item.manifest.containerPrompt)))
  const sections: string[] = []
  for (const descriptor of targets) {
    try {
      const runtime = await getPluginRuntime(descriptor)
      const prompt = await withPluginCallContext(
        { workspace: { path: opts.workspacePath, name: opts.workspaceName }, language: domain.getLanguage() === 'en' ? 'en' : 'zh' },
        () => runtime.prompt.render('\n\n', Array.isArray(descriptor.manifest.containerPrompt) ? descriptor.manifest.containerPrompt : undefined)
      )
      const body = prompt.trim()
      if (body) sections.push(body)
    } catch (err) {
      console.warn(`[container] 插件 ${descriptor.id} 提示词渲染失败（跳过该段）：`, err)
      appLog.warn(
        'container',
        `插件 ${descriptor.id} 提示词渲染失败（跳过该段）`,
        err instanceof Error ? (err.stack ?? err.message) : String(err)
      )
    }
  }
  return sections.join('\n\n')
}
