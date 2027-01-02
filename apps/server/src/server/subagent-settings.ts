/** 设置页与 AI 助手共用的内置子智能体生效视图；定义真源仍在 @fizz/agent。 */
import { SUBAGENT_SPECS } from '@fizz/agent'
import { BUILTIN_SUBAGENT_IDS, SUBAGENT_TOOL_KEYS, type BuiltinSubagentView, type SubagentSettings } from '@fizz/workspace/subagent-settings'

export function builtinSubagentViews(settings: SubagentSettings): BuiltinSubagentView[] {
  return BUILTIN_SUBAGENT_IDS.map((id) => {
    const spec = SUBAGENT_SPECS[id]
    const override = settings.overrides?.[id]
    const instructions = override?.instructions ?? spec.instructions
    const picked = new Set(override ? override.tools : spec.includeTools)
    return {
      id,
      name: override?.name ?? spec.name,
      description: override?.description ?? spec.description,
      ...(instructions ? { instructions } : {}),
      tools: SUBAGENT_TOOL_KEYS.filter((key) => picked.has(key)),
      overridden: override !== undefined
    }
  })
}
