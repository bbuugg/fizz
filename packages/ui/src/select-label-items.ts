/**
 * Base UI `Select` 的 `Select.Value` 只从 `Select.Root` 的 `items` prop 查 label：
 * 没传 `items` 且 `<SelectValue />` 为空时，触发器里显示的是原始 value（如 `custom` / `plugin:...`），
 * 即使下拉里渲染的是 `<SelectItem value="custom">自定义命令</SelectItem>`。
 *
 * 这里从 `<Select>` 的 JSX children 中收集已写明的 `<SelectItem value=...>{label}</SelectItem>`，
 * 生成 `items` 自动传给 Root：
 * - 调用方显式传了 `items` 时不用它；
 * - `<SelectValue>` 自带 children 时 Base UI 也优先用 children，不受影响；
 * - Base UI 内部只把 `items` 用于 Value 标签解析，不改变 typeahead / 键盘导航行为。
 */
import { isValidElement, type ReactNode } from 'react'

const ITEM_MARKER = '__fizzSelectItemOption'

export interface InferredSelectItem {
  value: unknown
  label: ReactNode
}

/** 给各份 `SelectItem` 组件打标记，避免纯函数反向 import `select.tsx` 形成循环依赖。 */
export function markSelectItemComponent<T extends object>(component: T): T {
  Object.assign(component, { [ITEM_MARKER]: true })
  return component
}

function isSelectItemElement(type: unknown): boolean {
  return (
    (typeof type === 'function' || typeof type === 'object') &&
    type !== null &&
    (type as Record<string, unknown>)[ITEM_MARKER] === true
  )
}

/** 收集 JSX 中直接写明的 SelectItem（含数组 / Fragment / SelectGroup 嵌套）；找不到时返回 undefined。 */
export function collectSelectItems(children: ReactNode): InferredSelectItem[] | undefined {
  const out: InferredSelectItem[] = []

  const visit = (node: ReactNode): void => {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (!isValidElement(node)) return
    if (isSelectItemElement(node.type)) {
      const props = node.props as { value?: unknown; label?: ReactNode; children?: ReactNode }
      if (props.value === undefined) return
      if (out.some(item => item.value === props.value)) return
      out.push({ value: props.value, label: props.label ?? props.children })
      return
    }
    // 只深入已经作为 children 存在的节点（原生元素 / Fragment / Group 等）；
    // 自定义组件内部 return 的 SelectItem 在运行时才会生成，不在这里猜测执行组件。
    const childrenProp = (node.props as { children?: ReactNode } | null)?.children
    if (childrenProp !== undefined) visit(childrenProp)
  }

  visit(children)
  return out.length > 0 ? out : undefined
}
