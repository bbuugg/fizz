/** 防回归：长表单只能在弹窗内部滚动，标题与操作按钮不能随表单滚走。
 * 使用 Node 静态渲染检查布局结构约定，不启动浏览器，也不把它当作实际屏幕尺寸验证。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DialogFooter } from '@fizz/ui/dialog'
import { emptySubagentDraft, SubagentDialog } from './SubagentDialog'

type BoxProps = { children?: ReactNode; className?: string; id?: string; 'data-dialog-scroll'?: string }
const mocks = vi.hoisted(() => ({
  content: null as BoxProps | null,
  header: null as BoxProps | null,
  footer: null as BoxProps | null
}))
vi.mock('@fizz/ui/dialog', () => ({
  Dialog: ({ children }: BoxProps) => createElement('div', null, children),
  DialogContent: (props: BoxProps) => {
    mocks.content = props
    return createElement('div', null, props.children)
  },
  DialogHeader: (props: BoxProps) => {
    mocks.header = props
    return createElement('header', props)
  },
  DialogFooter: (props: BoxProps) => {
    mocks.footer = props
    return createElement('footer', props)
  },
  DialogTitle: (props: BoxProps) => createElement('h2', props),
  DialogDescription: (props: BoxProps) => createElement('p', props)
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))

beforeEach(() => { mocks.content = null; mocks.header = null; mocks.footer = null })

describe('子智能体弹窗的滚动边界', () => {
  it.each([undefined, 'custom-test'])('新建 / 编辑 %j 都限制总高度，仅字段区可滚动', (id) => {
    const html = renderToStaticMarkup(createElement(SubagentDialog, {
      open: true,
      initial: { ...emptySubagentDraft(), id, name: '长表单', instructions: '很长的指令\n'.repeat(100) },
      modelChoices: [], onOpenChange: vi.fn(), onSubmit: vi.fn(async () => null)
    }))
    expect(mocks.content?.className?.split(' ')).toEqual(expect.arrayContaining([
      'flex', 'flex-col', 'max-h-[85dvh]', 'overflow-hidden', 'sm:max-w-md'
    ]))
    expect(mocks.header?.className).toContain('shrink-0')
    expect(mocks.footer?.className).toContain('shrink-0')

    const form = Children.toArray(mocks.content?.children).find(
      (child): child is ReactElement<BoxProps> => isValidElement(child) && child.type === 'form'
    )
    expect(form?.props['data-dialog-scroll']).toBe('')
    expect(form?.props.className?.split(' ')).toEqual(expect.arrayContaining(['min-h-0', 'flex-1', 'overflow-y-auto']))
    const children = Children.toArray(mocks.content?.children).filter(isValidElement)
    // Footer 是表单滚动区的同级；移出表单的提交按钮仍关联到同一个原生 form。
    expect(children.at(-1)?.type).toBe(DialogFooter)
    const submit = Children.toArray(mocks.footer?.children).find(
      (child): child is ReactElement<{ type?: string; form?: string }> =>
        isValidElement<{ type?: string }>(child) && child.props.type === 'submit'
    )
    expect(form?.props.id).toBeTruthy()
    expect(submit?.props.form).toBe(form?.props.id)
    expect(html).toContain('type="submit"')
    expect(html).toContain('长表单')
  })
})
