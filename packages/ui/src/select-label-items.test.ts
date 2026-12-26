/**
 * 这条测试在防什么回归：Base UI Select 未传 `items` 时触发器显示原始 value（CLI agents 弹窗一排下拉
 * 全显示 `custom` / `arg`）；以及自动提取破坏显式 label / 重复 value / 非 SelectItem 子节点时的边界。
 */
import { createElement, Fragment, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { collectSelectItems, markSelectItemComponent } from './select-label-items'

const FakeItem = markSelectItemComponent(function FakeItem(_props: { value: unknown; children?: ReactNode; label?: ReactNode }) {
  return null
})

function item(value: unknown, label: ReactNode, extra?: { label?: ReactNode }): ReactNode {
  return createElement(FakeItem, { value, children: label, ...extra })
}

describe('collectSelectItems', () => {
  it('从 SelectTrigger / SelectContent 混合 JSX、数组与 Fragment 中提取 value → label', () => {
    const children = [
      createElement('button', { key: 'trigger' }, createElement('span', null, 'placeholder')),
      createElement(
        'div',
        { key: 'content' },
        item('custom', '自定义命令'),
        createElement(
          Fragment,
          { key: 'frag' },
          item('auto', '自动检测'),
          item('path', '指定路径', { label: '绝对路径标签' })
        )
      )
    ]
    expect(collectSelectItems(children)).toEqual([
      { value: 'custom', label: '自定义命令' },
      { value: 'auto', label: '自动检测' },
      { value: 'path', label: '绝对路径标签' }
    ])
  })

  it('去重保留首个匹配，跳过无 value 的项；无选项或纯自定义组件内部生成时返回 undefined', () => {
    expect(collectSelectItems([
      item('a', '第一个 A'),
      item('a', '重复 A'),
      createElement(FakeItem, { value: undefined, children: '空值' } as never)
    ])).toEqual([{ value: 'a', label: '第一个 A' }])

    expect(collectSelectItems(createElement('div', null, '普通文本'))).toBeUndefined()
    expect(collectSelectItems(null)).toBeUndefined()
    function CustomOptions() {
      return item('inside', '内部生成')
    }
    expect(collectSelectItems(createElement(CustomOptions))).toBeUndefined()
  })
})
