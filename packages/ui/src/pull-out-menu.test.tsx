/** 防回归：液态拉出菜单的收起态必须不可交互，且入口只有一颗。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PullOutMenu, type PullOutMenuItem } from './pull-out-menu'

const items: PullOutMenuItem[] = [
  { id: 'quick', label: '快捷功能 A', icon: <span>i</span>, onSelect: vi.fn() },
  { kind: 'separator', id: 'sep' },
  { kind: 'label', id: 'label', label: '选择终端' },
  { id: 'disabled', label: '禁用项', disabled: true, onSelect: vi.fn() },
  { id: 'checked', label: '当前项', trailing: <span>ok</span>, onSelect: vi.fn() },
  { id: 'danger', label: '结束连接', danger: true, icon: <span>!</span>, onSelect: vi.fn() },
]

describe('PullOutMenu', () => {
  it('渲染唯一入口与收起态菜单（inert + aria-hidden，项不进 Tab 顺序）', () => {
    const html = renderToStaticMarkup(<PullOutMenu items={items} label="面板操作" />)
    expect(html).toContain('data-pull-out-menu')
    expect(html).toContain('data-state="closed"')
    expect(html).toContain('aria-label="面板操作"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('role="menu"')
    expect(html).toContain('inert')
    expect(html).toContain('快捷功能 A')
    expect(html).toContain('role="separator"')
    expect(html).toContain('选择终端')
    expect(html).toContain('禁用项')
    expect(html).toContain('当前项')
    // 菜单卡片收起时 aria-hidden，且所有菜单项默认 tabIndex = -1
    expect(html).toMatch(/role="menu"[^>]*aria-hidden="true"/)
    expect((html.match(/role="menuitem"/g) ?? []).length).toBe(4)
    expect((html.match(/role="menuitem"[^>]*tabindex="-1"/g) ?? []).length).toBe(4)
    expect(html).toContain('data-menu-item="danger"')
    expect(html).toMatch(/data-menu-item="danger"[^>]*class="[^"]*text-destructive/)
    // 唯一入口：只有一个 aria-haspopup
    expect((html.match(/aria-haspopup="menu"/g) ?? []).length).toBe(1)
  })

  it('按触发器直径等比缩放液态 SVG，卡片保持紧凑宽度', () => {
    const html = renderToStaticMarkup(<PullOutMenu items={items} label="操作" size={36} />)
    // 36 / 48 = 0.75
    expect(html).toContain('scale(0.75)')
    expect(html).toContain('width:36px;height:36px')
    expect(html).toContain('width:224px')
  })

  it('带 children 的项是子菜单入口（aria-haspopup + 右箭头），子级内容不直接铺开', () => {
    const withSub: PullOutMenuItem[] = [
      { id: 'shells', label: '选择终端', children: [{ id: 'zsh', label: 'zsh', onSelect: vi.fn() }] },
      { id: 'browser', label: '浏览器', onSelect: vi.fn() }
    ]
    const html = renderToStaticMarkup(<PullOutMenu items={withSub} label="面板操作" backLabel="返回" />)
    expect(html).toContain('data-submenu="true"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('选择终端')
    // 子项只在该项的 children 里，根级不渲染
    expect(html).not.toContain('>zsh<')
    // 根级没有返回行
    expect(html).not.toContain('aria-label="返回"')
  })

  it('卡片挂跟随指针的边缘流光（只亮边框一圈，不换底色）', () => {
    const html = renderToStaticMarkup(<PullOutMenu items={items} label="面板操作" />)
    expect(html).toContain('--lens-opacity')
    expect(html).toContain('mask-composite:exclude')
    expect(html).toContain('bg-popover')
  })

  it('空菜单也渲染入口（是否隐藏由壳层按登记表决定）', () => {
    const html = renderToStaticMarkup(<PullOutMenu items={[]} label="面板操作" />)
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).not.toContain('role="menuitem"')
  })
})
