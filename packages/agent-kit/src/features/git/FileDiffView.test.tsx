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
})
