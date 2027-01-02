/** 上游勾选只改清单与名称，不丢已有模型的窗口、能力，也不触碰筛选外的条目。 */
import type { AiModelEntry } from '@fizz/workspace/model-settings'

export function mergePickedModels(
  models: readonly AiModelEntry[],
  picked: readonly string[],
  unpicked: readonly string[],
  names: ReadonlyMap<string, string>
): AiModelEntry[] {
  const known = new Set(models.map((model) => model.id))
  const kept = models.filter((model) => !unpicked.includes(model.id)).map((model) => {
    const name = names.get(model.id)
    return name === undefined ? model : { ...model, name: name.trim() || model.id }
  })
  const added: AiModelEntry[] = [...new Set(picked)]
    .filter((id) => !known.has(id))
    .map((id) => ({ id, name: names.get(id)?.trim() || id }))
  return [...kept, ...added]
}
