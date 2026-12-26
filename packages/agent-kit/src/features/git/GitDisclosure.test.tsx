/** 防回归：侧栏调宽不追赶旧坐标；展开区标题可直接拖动，松手不误折叠。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { GitSection, GitSectionStack, useGitHeaderResize } from './GitDisclosure'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))

function Header({ id }: { id: 'history' | 'stashes' }) {
  const { onPointerDown } = useGitHeaderResize(id, () => {})
  return <button data-resize={onPointerDown ? id : undefined}>{id}</button>
}

describe('Git 分区定位', () => {
  it.each([
    [true, true, true, ['history', 'stashes']],
    [true, false, true, ['stashes']],
    [false, true, true, ['stashes']],
    [false, false, true, []]
  ] as const)('更改=%s 历史=%s 贮藏=%s 时只给上方有展开区的展开标题绑定拖动', (changes, historyOpen, stashesOpen, handles) => {
    const content = <><Header id="history" /><Header id="stashes" /></>
    const html = renderToStaticMarkup(<GitSectionStack changes={changes} sections={{ content, historyOpen, stashesOpen }}>{null}</GitSectionStack>)
    expect(Array.from(html.matchAll(/data-resize="(\w+)"/g), match => match[1])).toEqual(handles)
  })
  it.each([true, false])('分区 open=%s 时不跟踪位置', open => {
    const html = renderToStaticMarkup(<GitSection open={open}>列表</GitSection>)
    expect(html).toContain('transition:flex-grow')
    expect(html).not.toContain('transform:')
  })

  it.each([true, false])('historyOpen=%s 时只在展开区之间提供分隔条', historyOpen => {
    const content = <><GitSection open={historyOpen} id="history">历史</GitSection><GitSection open id="stashes">贮藏</GitSection></>
    const html = renderToStaticMarkup(<GitSectionStack changes sections={{ content, historyOpen, stashesOpen: true }}>
      <GitSection open>更改</GitSection>
    </GitSectionStack>)
    expect(html.match(/role="separator"/g)).toHaveLength(historyOpen ? 2 : 1)
    expect(html.indexOf('历史')).toBeLessThan(html.indexOf('贮藏'))
  })
})
