/** 防回归：关闭时保留弹窗标题和表单，避免离场动画期间字段消失、变高 / 变矮。仅测状态与 JSX，不模拟浏览器动画。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { Dialog, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { NumberField } from '@fizz/ui/number-field'
import { Switch } from '@fizz/ui/switch'
import { Select } from '@fizz/ui/select'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { ModelsTab } from './ModelsTab'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => {
      hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next
    }]
  },
  useRef: (current: unknown) => ({ current }),
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? `{${key}}`)),
}))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return []
    return [child, ...elements(child.props.children as ReactNode)]
  })
}
function find(tree: ReactNode, predicate: (element: Element) => boolean): Element {
  const found = elements(tree).find(predicate)
  if (!found) throw new Error('Expected JSX element')
  return found
}
function contents(dialog: Element) {
  return elements(dialog).filter((element) =>
    [DialogTitle, Input, NumberField, Switch, Select].includes(element.type as typeof Input),
  ).map((element) => ({
    type: element.type, value: element.props.value, checked: element.props.checked,
    title: element.type === DialogTitle ? element.props.children : undefined,
  }))
}
function fixture(saved = true) {
  const app = {
    models: [{ id: 'cfg', name: 'Gateway', kind: 'openai', baseURL: 'https://example.invalid',
      models: [{ id: 'test-model', contextWindow: 200_000,
        settings: { toolCall: false, maxOutputTokens: 8_000, apiStyle: 'responses' } }] }],
    saveModel: vi.fn(async () => saved),
  } as unknown as AgentApp
  const render = () => { hooks.cursor = 0; return ModelsTab({ app }) }
  const dialog = (tree: ReactNode, index: number) => elements(tree).filter((el) => el.type === Dialog)[index]
  const click = (label: string) => {
    const button = find(render(), (el) => el.props['aria-label'] === label)
    ;(button.props.onClick as () => void)()
  }
  const submit = async (index: number) => {
    const form = find(dialog(render(), index), (el) => el.type === 'form')
    ;(form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault() {} })
    await vi.waitFor(() => expect(app.saveModel).toHaveBeenCalledOnce())
    await Promise.resolve()
  }
  return { app, render, dialog, click, submit }
}

beforeEach(() => { hooks.values = []; hooks.cursor = 0 })

describe('模型弹窗离场内容稳定', () => {
  it('模型保存成功只关闭，不在退出期间切成新增标题或移除接口风格字段', async () => {
    const f = fixture()
    f.click('编辑模型 test-model')
    const before = f.dialog(f.render(), 1)
    expect(before.props.open).toBe(true)
    await f.submit(1)
    const after = f.dialog(f.render(), 1)
    expect(after.props.open).toBe(false)
    expect(contents(after)).toEqual(contents(before))
    f.click('编辑模型 test-model')
    expect(f.dialog(f.render(), 1).props.open).toBe(true)
  })

  it('取消关闭也保留内容；下一次新增重新初始化，而不是沿用编辑值', () => {
    const f = fixture()
    f.click('编辑模型 test-model')
    const before = f.dialog(f.render(), 1)
    ;(before.props.onOpenChange as (open: boolean) => void)(false)
    const after = f.dialog(f.render(), 1)
    expect(after.props.open).toBe(false)
    expect(contents(after)).toEqual(contents(before))
    const add = find(f.render(), (el) => typeof el.props.onClick === 'function' &&
      Children.toArray(el.props.children as ReactNode).includes('添加模型'))
    ;(add.props.onClick as () => void)()
    const added = f.dialog(f.render(), 1)
    expect(added.props.open).toBe(true)
    expect(find(added, (el) => el.type === DialogTitle).props.children).toBe('添加模型')
    expect(find(added, (el) => el.type === Input).props.value).toBe('')
  })

  it('保存失败保持弹窗打开和原表单', async () => {
    const f = fixture(false)
    f.click('编辑模型 test-model')
    const before = f.dialog(f.render(), 1)
    await f.submit(1)
    const after = f.dialog(f.render(), 1)
    expect(after.props.open).toBe(true)
    expect(contents(after)).toEqual(contents(before))
  })

  it('网关配置保存时同样保留标题、类型和表单内容', async () => {
    const f = fixture()
    f.click('编辑 Gateway 的网关设置')
    const before = f.dialog(f.render(), 0)
    await f.submit(0)
    const after = f.dialog(f.render(), 0)
    expect(after.props.open).toBe(false)
    expect(contents(after)).toEqual(contents(before))
  })
})
