/** 防回归：刷新后尚未拖动的 half 组也必须走数值 flex-basis 开合，不能用百分比 max-height 换出无动画路径。静态渲染不代替浏览器动画验收。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SidebarGroup } from './SidebarGroups'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (key: string) => key
}))

function contentMarkup(open: boolean, height?: number, resizing?: boolean): string {
  const html = renderToStaticMarkup(
    <SidebarGroup title="已归档" size="half" open={open} height={height} resizing={resizing}>
      <div>归档会话</div>
    </SidebarGroup>
  )
  return html.slice(html.indexOf('data-sidebar-group-content'))
}

describe('SidebarGroup height transitions', () => {
  it('未拖过的初始收起态保留数值 basis 和与展开态相同的 50% 上限', () => {
    const html = contentMarkup(false)
    expect(html).toContain('flex:0 1 0px')
    expect(html).toContain('max-height:50%')
    expect(html).not.toContain('max-height:0%')
    expect(html).toContain('data-sidebar-group-natural')
  })

  it('未拖过的展开态也有数值 basis，而非 auto；继续保留开合过渡和减少动态效果选项', () => {
    const html = contentMarkup(true)
    expect(html).toMatch(/flex:0 1 \d+px/)
    expect(html).not.toContain('flex:0 1 auto')
    expect(html).toContain('transition-[flex-grow,flex-basis,min-height,max-height,opacity]')
    expect(html).toContain('motion-reduce:transition-none')
  })

  it('拖动后的定高开合仍在 0 与记住的高度间过渡，拖动期间不加过渡', () => {
    expect(contentMarkup(true, 180)).toContain('flex:0 0 180px')
    expect(contentMarkup(false, 180)).toContain('flex:0 0 0px')
    expect(contentMarkup(true, 180, true)).not.toContain('transition-[')
    expect(contentMarkup(true, 180)).toContain('data-sidebar-group-natural')
    expect(contentMarkup(false, 180)).toContain('data-sidebar-group-natural')
  })

  it('收起内容仍挂载且 inert，展开后恢复无障碍交互', () => {
    expect(contentMarkup(false)).toContain('inert=""')
    expect(contentMarkup(false)).toContain('归档会话')
    expect(contentMarkup(true)).not.toContain('inert=""')
  })

  it('不改变 max / fill 两档的高度策略，也不为它们增加测量内层', () => {
    const max = renderToStaticMarkup(<SidebarGroup size="max">内容</SidebarGroup>)
    const fill = renderToStaticMarkup(<SidebarGroup size="fill">内容</SidebarGroup>)
    expect(max).toContain('max-height:160px')
    expect(fill).toContain('flex:1 1 0;min-height:96px')
    expect(max).not.toContain('data-sidebar-group-natural')
    expect(fill).not.toContain('data-sidebar-group-natural')
  })
})
