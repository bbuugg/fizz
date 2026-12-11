/**
 * 防回归：主机侧栏搜索的过滤规则。
 *
 * 三条口径（见 `host-search.ts` 文件头）：分组名命中 = 整棵子树保留；条目名命中 =
 * 保留祖先链；全不命中 = 分支消失。这里把它们钉住，别在改 UI 时顺手改坏。
 */
import { describe, expect, it } from 'vitest'
import { buildGroupTree, type GroupNode } from '@fizz/agent-kit/shared/lib/group-tree'
import { filterHostTree } from './host-search'

interface G {
  id: string
  parentId?: string
  name: string
}

interface I {
  id: string
  groupId?: string
  name: string
}

const groups: G[] = [
  { id: 'prod', name: '生产' },
  { id: 'prod-web', parentId: 'prod', name: 'Web' },
  { id: 'dev', name: '开发' }
]

const hosts: I[] = [
  { id: 'h1', groupId: 'prod', name: 'api-01' },
  { id: 'h2', groupId: 'prod-web', name: 'web-01' },
  { id: 'h3', groupId: 'dev', name: 'dev-box' },
  { id: 'h4', name: 'loose-box' }
]

const tree: GroupNode<G, I>[] = buildGroupTree(groups, hosts)
const ungrouped = hosts.filter((host) => !host.groupId)

/** 摊平成「分组名 → 条目名」，断言更直观 */
function flatten(nodes: GroupNode<G, I>[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  const walk = (node: GroupNode<G, I>): void => {
    out[node.group.name] = node.items.map((item) => item.name)
    for (const child of node.children) walk(child)
  }
  for (const node of nodes) walk(node)
  return out
}

describe('filterHostTree', () => {
  it('空查询原样返回，不复制树', () => {
    const result = filterHostTree(tree, ungrouped, '   ')
    expect(result.tree).toBe(tree)
    expect(result.ungrouped).toBe(ungrouped)
  })

  it('条目名命中时保留整条祖先链', () => {
    const result = filterHostTree(tree, ungrouped, 'web-01')
    expect(flatten(result.tree)).toEqual({
      生产: [],
      Web: ['web-01']
    })
    expect(result.ungrouped).toEqual([])
    expect(result.total).toBe(1)
  })

  it('分组名命中时整棵子树原样保留，组内不再按名字筛', () => {
    const result = filterHostTree(tree, ungrouped, '生产')
    expect(flatten(result.tree)).toEqual({
      生产: ['api-01'],
      Web: ['web-01']
    })
    expect(result.total).toBe(2)
  })

  it('未分组条目单独匹配', () => {
    const result = filterHostTree(tree, ungrouped, 'loose')
    expect(result.tree).toEqual([])
    expect(result.ungrouped.map((item) => item.name)).toEqual(['loose-box'])
    expect(result.total).toBe(1)
  })

  it('全不命中时树为空、total 为 0', () => {
    const result = filterHostTree(tree, ungrouped, 'nothing-here')
    expect(result.tree).toEqual([])
    expect(result.ungrouped).toEqual([])
    expect(result.total).toBe(0)
  })

  it('大小写不敏感', () => {
    expect(filterHostTree(tree, ungrouped, 'WEB-01').total).toBe(1)
  })
})
