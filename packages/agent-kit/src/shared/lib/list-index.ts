/** 不可变清单按数组引用建立一次索引，流式期间避免每个标签每帧线性 find。 */
const indexes = new WeakMap<readonly object[], Map<string, object>>()

export function itemById<T extends { id: string }>(items: readonly T[], id: string): T | undefined {
  let index = indexes.get(items)
  if (!index) {
    index = new Map(items.map(item => [item.id, item]))
    indexes.set(items, index)
  }
  return index.get(id) as T | undefined
}
