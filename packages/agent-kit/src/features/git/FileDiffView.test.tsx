/** 防回归：工具 diff 可独立关闭折行，文件面板仍跟随全局偏好；覆盖偏好时也必须无条件调用 Hook。静态渲染不代替浏览器布局验证。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FileDiffView } from './FileDiffView'

const prefs = vi.hoisted(() => ({ useWordWrap: vi.fn((): 'on' | 'off' => 'on') }))
vi.mock('@fizz/agent-kit/shared/lib/editor-view-prefs', () => ({
  useWordWrap: prefs.useWordWrap,
  setWordWrap: vi.fn()
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string) => text
}))

const hunks = [{ lines: [{ type: 'add' as const, text: `  ${'long code '.repeat(100)}` }] }]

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

  // 防回归：Electron 壳没有原生右键菜单，diff 正文必须挂上自建的 context-menu 触发器；
  // 菜单项（复制选中 / 全选）在 portal 里、SSR 下不渲染，这里只钉住入口存在。
  it('正文挂上右键菜单触发器', () => {
    const html = renderToStaticMarkup(<FileDiffView path="a.ts" hunks={hunks} />)
    expect(html).toContain('data-slot="context-menu-trigger"')
  })

  /**
   * 防回归：`ContextMenuTrigger` 自带 `touch-menu-trigger`，触屏媒体查询会禁掉选择。
   * diff 正文必须显式留出口（`data-allow-select`），否则带触摸屏的机器上鼠标拖动也选不中
   * 代码（用户报过「加了右键菜单后滑动选不中」）。行号那几格仍由 `DiffRows` 的
   * `select-none` 挡住，复制时只有代码。
   */
  it('正文触发器保留文本选择（触屏禁选规则可被豁免）', () => {
    const html = renderToStaticMarkup(<FileDiffView path="a.ts" hunks={hunks} />)
    expect(html).toContain('data-allow-select')
    expect(html).toContain('touch-menu-trigger')
  })
})
