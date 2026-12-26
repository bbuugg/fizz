/** 防回归：侧栏收起后不再把搜索 / 展开按钮搬到右上角，也不为它们预留标签栏宽度；展开态与手机端保留搜索。 */
import { useContext } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HeaderLayoutContext, ShellChrome, WorkspaceLayout } from './WorkspaceLayout'

const host = vi.hoisted(() => ({ capabilities: { nativeTitleBar: false } }))
vi.mock('@fizz/agent-client/host', () => ({ getAgentHost: () => host }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
vi.mock('@fizz/agent-kit/shared/components/AppBrand', () => ({ AppBrand: () => <span>Fizz</span> }))
vi.mock('@fizz/agent-kit/shared/lib/sidebar-collapsed', () => ({ setSidebarCollapsed: vi.fn() }))
vi.mock('./MobileSidebarToggle', () => ({ MobileSidebarToggle: () => null }))
vi.mock('./TitleBarSearch', () => ({ TitleBarSearch: () => <button aria-label="搜索" /> }))

function Insets() {
  const { rightInset } = useContext(HeaderLayoutContext)
  return <span data-right-inset={rightInset} />
}
const render = (collapsed: boolean) => renderToStaticMarkup(
  <WorkspaceLayout mobile={false} collapsed={collapsed} hasSidebar main={<Insets />}>{null}</WorkspaceLayout>,
)

beforeEach(() => { host.capabilities.nativeTitleBar = false })

describe('侧栏收起后的标题栏', () => {
  it('网页隐藏右上角两颗操作，保留 logo 展开入口，不留空白占位', () => {
    const html = render(true)
    expect(html).not.toContain('aria-label="搜索"')
    expect(html).not.toContain('lucide-panel-left-open')
    expect(html).toContain('aria-label="展开侧栏"')
    expect(html).toContain('data-right-inset="6"')
  })

  it('网页展开时保留左侧搜索和收起按钮', () => {
    const html = render(false)
    expect(html).toContain('aria-label="搜索"')
    expect(html).toContain('lucide-panel-left')
  })

  it('原生桌面标题栏收起后右上角不再出现搜索，也不再重复放展开侧栏按钮', () => {
    host.capabilities.nativeTitleBar = true
    const html = render(true)
    expect(html).not.toContain('aria-label="搜索"')
    expect(html).not.toContain('lucide-panel-left-open')
    expect(html).toContain('data-right-inset="30"')
  })

  it('手机布局不受桌面侧栏的折叠状态影响', () => {
    const html = renderToStaticMarkup(
      <WorkspaceLayout mobile collapsed hasSidebar main={null}>{null}</WorkspaceLayout>,
    )
    expect(html).toContain('aria-label="搜索"')
  })

  it('原生桌面融合态下窗口控制区与标签栏同高，不因顶部留白压矮导致图标偏高', () => {
    host.capabilities.nativeTitleBar = true
    const html = renderToStaticMarkup(
      <ShellChrome.Provider
        value={{ windowControls: <span>controls</span>, windowControlsWidth: 132 }}
      >
        <WorkspaceLayout mobile={false} collapsed={false} hasSidebar main={null}>{null}</WorkspaceLayout>
      </ShellChrome.Provider>,
    )
    const controls = html.match(/<div class="absolute z-30 flex items-center[^"]*"/)?.[0] ?? ''
    expect(controls).toContain('h-[var(--app-titlebar-height)]')
    expect(controls).toContain('md:top-1.5')
    expect(controls).not.toContain('-_0.375rem')
  })

  it('标题栏排在主区域之后：拖拽区按 DOM 顺序覆盖主面板溢出标签的 no-drag', () => {
    const html = render(false)
    // 主面板标签栏横向滚动时，滚出视口的 app-no-drag 标签矩形会伸进标题栏且不被裁剪；
    // 标题栏的 app-drag 必须在它之后声明，否则整块侧栏顶部拖不动。
    expect(html.indexOf('<main')).toBeLessThan(html.indexOf('<header'))
  })
})
