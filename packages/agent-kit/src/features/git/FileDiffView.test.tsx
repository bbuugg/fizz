/** 防回归：工具 diff 可独立关闭折行，文件面板仍跟随全局偏好；覆盖偏好时也必须无条件调用 Hook。静态渲染不代替浏览器布局验证。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FileDiffView } from './FileDiffView'
import type { SelectionBubbleLayerProps } from '@fizz/agent-kit/shared/components/SelectionBubble'
import { DiffToolbar } from './DiffToolbar'

const prefs = vi.hoisted(() => ({ useWordWrap: vi.fn((): 'on' | 'off' => 'on') }))
const captureBubble = vi.hoisted(() => vi.fn())
const captureToolbar = vi.hoisted(() => vi.fn())
vi.mock('@fizz/agent-kit/shared/components/SelectionBubble', () => ({
  SelectionBubbleLayer: (props: unknown) => { captureBubble(props); return null }
}))
vi.mock('./DiffToolbar', async (original) => {
  const actual = await original<typeof import('./DiffToolbar')>()
  return { ...actual, DiffToolbar: (props: Parameters<typeof DiffToolbar>[0]) => { captureToolbar(props); return actual.DiffToolbar(props) } }
})
vi.mock('@fizz/agent-kit/shared/lib/editor-view-prefs', () => ({
  useWordWrap: prefs.useWordWrap,
  setWordWrap: vi.fn()
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string) => text
}))

const hunks = [{ lines: [{ type: 'add' as const, text: `  ${'long code '.repeat(100)}` }] }]

describe('diff 编辑入口定位', () => {
  const changes = [{ oldStart: 50, newStart: 40, lines: [
    { type: 'context' as const, text: 'same' },
    { type: 'del' as const, text: 'old' },
    { type: 'add' as const, text: 'new' }
  ] }]
  it('工具条打开时传首处改动，而不是 hunk 上下文首行', () => {
    const open = vi.fn()
    renderToStaticMarkup(<FileDiffView path="a.ts" hunks={changes} toolbar onOpenInFiles={open} />)
    const props = captureToolbar.mock.calls.at(-1)![0] as Parameters<typeof DiffToolbar>[0]
    props.onOpenInFiles!()
    expect(open).toHaveBeenCalledWith(41)
  })
  it('选区气泡编辑使用捕获的首行，并保留复制 / 全选 / 添加到会话', () => {
    const open = vi.fn()
    renderToStaticMarkup(<FileDiffView path="a.ts" hunks={changes} onOpenInFiles={open} onInsertSnippet={vi.fn()} />)
    const props = captureBubble.mock.calls.at(-1)![0] as SelectionBubbleLayerProps<{ line: number | undefined }>
    expect(props.actions.map(action => action.id)).toEqual(['edit', 'insert', 'copy', 'select-all'])
    expect(props.capture).toBeTypeOf('function')
    const edit = props.actions.find(action => action.id === 'edit')!
    if (edit.kind === 'copy') throw new Error('edit must be an action')
    edit.onSelect({ line: 87 }, {} as never)
    expect(open).toHaveBeenCalledWith(87)
  })
  it.each([false, true])('没有打开能力或文件已删除时不渲染编辑气泡（deleted=%s）', (deleted) => {
    renderToStaticMarkup(<FileDiffView path="a.ts" hunks={changes} deleted={deleted} onOpenInFiles={deleted ? vi.fn() : undefined} />)
    const props = captureBubble.mock.calls.at(-1)![0] as SelectionBubbleLayerProps
    expect(props.actions.map(action => action.id)).not.toContain('edit')
  })
  it.each(['unified', 'split'] as const)('两种视图都带代码选择与行号映射标记（%s）', (viewMode) => {
    const html = renderToStaticMarkup(<FileDiffView path="a.ts" hunks={changes} viewMode={viewMode} />)
    expect(html).toContain('data-diff-line="add::41"')
    expect(html).toContain('data-diff-code=""')
    expect(html).toContain('data-allow-select=""')
  })
})

describe('已删除文件的差异', () => {
  it('删除标记不能遮住 Git 返回的原文', () => {
    const removed = [{ lines: [{ type: 'del' as const, text: 'removedLine', oldNo: 1 }] }]
    const html = renderToStaticMarkup(<FileDiffView path="old.ts" deleted hunks={removed} />)
    expect(html).toContain('removedLine')
    expect(html).not.toContain('没有原文可对比')
  })

  it('没有文本差异时才显示删除提示', () => {
    const html = renderToStaticMarkup(<FileDiffView path="empty.ts" deleted hunks={[]} />)
    expect(html).toContain('文件已删除')
  })
})

describe('Diff 折行覆盖', () => {
  beforeEach(() => {
    prefs.useWordWrap.mockReset().mockReturnValue('on')
  })

  it('全局开启折行时可以独立关闭，保留完整长行与横向滚动', () => {
    const html = renderToStaticMarkup(<FileDiffView path="long.ts" hunks={hunks} wordWrap={false} />)
    expect(html).toContain(hunks[0]!.lines[0]!.text)
    expect(html).toContain('overflow-x-auto')
    expect(html).toContain('min-w-max')
    expect(html).toContain('shrink-0 whitespace-pre')
    expect(html).not.toContain('whitespace-pre-wrap')
    expect(prefs.useWordWrap).toHaveBeenCalledOnce()
  })

  it('面板长行在正文视口内双向滚动，横条不随文件末行滚出视野', () => {
    const html = renderToStaticMarkup(<FileDiffView path="long.ts" hunks={hunks} fill wordWrap={false} />)
    expect(html).toContain('overflow-auto')
    expect(html).not.toContain('no-scrollbar')
    expect(html).not.toContain('overflow-x-auto')
    expect(html).toContain('min-w-max')
  })

  it('提交详情的文件 diff（toolbar 但不 fill）关掉折行后保留横向滚动条', () => {
    const html = renderToStaticMarkup(<FileDiffView path="long.ts" hunks={hunks} toolbar wordWrap={false} />)
    expect(html).toContain('overflow-x-auto')
    expect(html).not.toContain('no-scrollbar')
    expect(html).toContain('min-w-max')
  })

  it('消息流工具卡（无 toolbar）继续隐藏横向滚动条', () => {
    const html = renderToStaticMarkup(<FileDiffView path="long.ts" hunks={hunks} wordWrap={false} />)
    expect(html).toContain('overflow-x-auto no-scrollbar')
  })

  it.each(['on', 'off'] as const)('未覆盖时继续跟随全局设置（%s）', (preference) => {
    prefs.useWordWrap.mockReturnValue(preference)
    const html = renderToStaticMarkup(<FileDiffView path="long.ts" hunks={hunks} />)
    expect(html.includes('whitespace-pre-wrap')).toBe(preference === 'on')
    expect(prefs.useWordWrap).toHaveBeenCalledOnce()
  })

  it('显式开启也覆盖全局关闭，且不跳过偏好 Hook', () => {
    prefs.useWordWrap.mockReturnValue('off')
    const html = renderToStaticMarkup(<FileDiffView path="long.ts" hunks={hunks} wordWrap />)
    expect(html).toContain('whitespace-pre-wrap')
    expect(prefs.useWordWrap).toHaveBeenCalledOnce()
  })

  it('面板模式（toolbar）才开启快捷键焦点与查找标记，消息流卡片不开启', () => {
    const panel = renderToStaticMarkup(<FileDiffView path="a.ts" hunks={hunks} toolbar />)
    expect(panel).toContain('tabindex="-1"')
    expect(panel).toContain('data-diff-find-root=""')
    const message = renderToStaticMarkup(<FileDiffView path="a.ts" hunks={hunks} />)
    expect(message).not.toContain('tabindex="-1"')
    expect(message).not.toContain('data-diff-find-root')
  })

  /**
   * 防回归：diff 正文的选区入口已从右键菜单换成通用选区气泡（`SelectionBubbleLayer`，
   * 浮层自挂 body，SSR 下不渲染）；旧的 `ContextMenuTrigger` 不得再回来 —— 它自带
   * `touch-menu-trigger`，触屏媒体查询会禁掉选择（用户报过「滑动选不中」）。
   * 正文必须继续保留 `data-allow-select` 出口，行号仍由 `DiffRows` 的 `select-none` 挡住。
   */
  it('正文使用选区气泡而不是右键菜单触发器，并保留文本选择出口', () => {
    const html = renderToStaticMarkup(<FileDiffView path="a.ts" hunks={hunks} />)
    expect(html).not.toContain('data-slot="context-menu-trigger"')
    expect(html).not.toContain('touch-menu-trigger')
    expect(html).toContain('data-git-diff-scroll')
    expect(html).toContain('data-allow-select')
  })
})
