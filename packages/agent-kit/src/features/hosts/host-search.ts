/**
 * 主机侧栏顶部搜索的**过滤规则**（纯函数，无 React）。
 *
 * 与「脚本面板」的搜索同一口径：只按**名称**做不区分大小写的子串匹配，
 * 命中的是主机 / 终端名或分组名。规则只有三条：
 *
 * 1. 分组名命中 → **整棵子树原样保留**（搜「生产」就是「把生产那台机器的一切都摆出来」，
 *    不是把组内再筛一遍）；
 * 2. 条目名命中 → 保留该条目，并保留它的**整条祖先链** —— 否则命中的子分组会因为没有
 *    父节点而看不见；
 * 3. 什么都没命中 → 该分支返回 `null`，调用方据此渲染空态。
 *
 * `total` 是保留下来的**条目数**（不含分组）：分组名命中但组内一台机器都没有时它是 0，
 * 界面据此说「没有匹配的主机」，而不是画一个空树。
 */
import type { GroupNode } from '@fizz/agent-kit/shared/lib/group-tree'

/** 过滤结果：树 + 未分组条目 + 保留下来的条目数 */
export interface HostSearchResult<G, I> {
  tree: GroupNode<G, I>[]
  ungrouped: I[]
  total: number
}

interface NamedGroup {
  name: string
}

interface NamedItem {
  name: string
}

/**
 * 按查询词过滤主机分组树。
 *
 * 空查询（或全空白）直接返回原树 —— 调用方不必在渲染前判断，避免出现「搜索框空着但树
 * 被复制了一份」的额外开销。
 */
export function filterHostTree<G extends NamedGroup, I extends NamedItem>(
  roots: GroupNode<G, I>[],
  ungrouped: I[],
  query: string
): HostSearchResult<G, I> {
  const keyword = query.trim().toLowerCase()
  if (!keyword) return { tree: roots, ungrouped, total: 0 }

  const matches = (name: string): boolean => name.toLowerCase().includes(keyword)
  let total = 0

  /**
   * `inherited` = 祖先分组名已经命中：整棵子树都要，组内不再逐条筛。
   * 没有它的话，搜「生产」只会保留叫「生产」的那一组自己的直接条目，
   * 子分组里的机器反而被按名字再筛一遍 —— 与「分组命中 = 整组都要」相矛盾。
   */
  const walk = (node: GroupNode<G, I>, inherited: boolean): GroupNode<G, I> | null => {
    const groupHit = inherited || matches(node.group.name)
    const items = groupHit ? node.items : node.items.filter((item) => matches(item.name))
    total += items.length
    const children: GroupNode<G, I>[] = []
    for (const child of node.children) {
      const kept = walk(child, groupHit)
      if (kept) children.push(kept)
    }
    // 自己没命中、子分组也没命中、条目也没有 → 这条分支整个消失
    if (!groupHit && items.length === 0 && children.length === 0) return null
    return { group: node.group, items, children }
  }

  const tree: GroupNode<G, I>[] = []
  for (const node of roots) {
    const kept = walk(node, false)
    if (kept) tree.push(kept)
  }
  const rest = ungrouped.filter((item) => matches(item.name))
  total += rest.length
  return { tree, ungrouped: rest, total }
}
