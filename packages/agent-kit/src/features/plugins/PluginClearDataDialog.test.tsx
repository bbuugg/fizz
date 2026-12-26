/** 防回归：清理必须显式选择类别，默认不选；取消不提交，执行中防重复 / 误关，失败保留重试。无 DOM 渲染。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { DialogContent } from '@fizz/ui/dialog'
const hooks = vi.hoisted(() => ({ cursor: 0, values: [] as unknown[], ref: { current: false } }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'clear-data',
  useRef: () => hooks.ref,
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }]
  },
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
import { PluginClearDataDialog } from './PluginClearDataDialog'
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child) ? [child, ...elements(child.props.children as ReactNode)] : [])
}
function fixture() {
  const props = { open: true, pluginName: 'Tools', onOpenChange: vi.fn(), onConfirm: vi.fn().mockResolvedValue(true) }
  const render = () => {
    hooks.cursor = 0
    const root = PluginClearDataDialog(props)
    const all = elements(root)
    const buttons = all.filter(el => el.type === Button)
    const boxes = all.filter(el => el.type === Checkbox)
    return {
      root, all, boxes,
      cancel: buttons[0]!, submit: buttons[1]!,
      choose: (index: number, value: boolean | 'indeterminate' = true) => (boxes[index]!.props.onCheckedChange as (checked: boolean | string) => void)(value),
      confirm: () => (buttons[1]!.props.onClick as () => Promise<void>)(),
      close: () => root.props.onOpenChange(false),
    }
  }
  return { props, render }
}
beforeEach(() => { hooks.cursor = 0; hooks.values = []; hooks.ref = { current: false } })
describe('PluginClearDataDialog', () => {
  it('默认三类均不选，确认禁用；安全取消按钮获得初始焦点', async () => {
    const f = fixture(); const view = f.render()
    expect(view.boxes).toHaveLength(3)
    expect(view.boxes.every(box => box.props.checked === false)).toBe(true)
    expect(view.submit.props.disabled).toBe(true)
    expect(view.cancel.props.autoFocus).toBe(true)
    expect(view.all.some(el => el.type === DialogContent)).toBe(true)
    await view.confirm()
    expect(f.props.onConfirm).not.toHaveBeenCalled()
  })
  it('只提交选中的类别，取消选择不残留；成功关闭并清空选择', async () => {
    const f = fixture()
    f.render().choose(0); f.render().choose(1); f.render().choose(2)
    f.render().choose(1, false)
    expect(f.render().submit.props.disabled).toBe(false)
    await f.render().confirm()
    expect(f.props.onConfirm).toHaveBeenCalledExactlyOnceWith(['settings', 'storage'], expect.any(Function))
    expect(f.props.onOpenChange).toHaveBeenCalledWith(false)
    expect(f.render().boxes.every(box => !box.props.checked)).toBe(true)
  })
  it('取消 / Esc 只关闭弹窗并重置，不启动清理', () => {
    const f = fixture(); f.render().choose(2); f.render().close()
    expect(f.props.onOpenChange).toHaveBeenCalledWith(false)
    expect(f.props.onConfirm).not.toHaveBeenCalled()
    expect(f.render().submit.props.disabled).toBe(true)
  })
  it('执行中禁止重复确认和误关，禁用选择；展示后台任务日志', async () => {
    const f = fixture()
    let finish!: (value: boolean) => void
    f.props.onConfirm.mockImplementation((_categories, report) => { report(['停止插件', '清理存储']); return new Promise(resolve => { finish = resolve }) })
    f.render().choose(2)
    const oldView = f.render()
    const pending = oldView.confirm()
    await oldView.confirm(); f.render().close()
    expect(f.props.onConfirm).toHaveBeenCalledOnce()
    expect(f.props.onOpenChange).not.toHaveBeenCalled()
    expect(f.render().submit.props.disabled).toBe(true)
    expect(f.render().all.find(el => el.type === 'fieldset')?.props.disabled).toBe(true)
    expect(f.render().all.find(el => el.type === 'pre')?.props.children).toBe('停止插件\n清理存储')
    finish(true); await pending
    expect(f.props.onOpenChange).toHaveBeenCalledOnce()
  })
  it('失败不误关，保留选择和日志供查看与重试', async () => {
    const f = fixture(); f.props.onConfirm.mockResolvedValueOnce(false)
    f.render().choose(1)
    await f.render().confirm()
    expect(f.props.onOpenChange).not.toHaveBeenCalled()
    expect(f.render().boxes[1]!.props.checked).toBe(true)
    expect(f.render().submit.props.disabled).toBe(false)
    await f.render().confirm()
    expect(f.props.onConfirm).toHaveBeenCalledTimes(2)
    expect(f.props.onOpenChange).toHaveBeenCalledWith(false)
  })
})
