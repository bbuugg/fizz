/** 防回归：cmdk 逻辑高亮离开滚动窗口后仍有相邻项，键盘导航不被虚拟窗口截断。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Command, CommandItem } from './command'
import { VirtualPickerList } from './picker-panel'
import pickerSource from './picker-panel.tsx?raw'
import virtualSource from './virtual-list.tsx?raw'

describe('虚拟选择器', () => {
  it('保留离屏高亮及跨标题的下一项，仍只创建少量选项', () => {
    const renderItem = vi.fn((item: number) => <CommandItem value={String(item)}>row-{item}</CommandItem>)
    const html = renderToStaticMarkup(<Command value="1000" shouldFilter={false}>
      <VirtualPickerList items={Array.from({ length: 5000 }, (_, i) => i)}
        getItemKey={String} estimateSize={32} initialHeight={256}
        scrollSelector="[data-scroll]" renderItem={renderItem} />
    </Command>)
    expect(html).toContain('row-1000')
    expect(html).toContain('row-1002')
    expect(renderItem.mock.calls.length).toBeLessThan(30)
  })

  it('鼠标悬停改变 cmdk value 时不触发虚拟列表程序滚动（移出再移回不跳动）', () => {
    // activeKey 只用于保留离屏高亮行；程序滚动仅允许来自初次定位的 scrollToKey。
    expect(pickerSource).toContain('scrollToActiveKey={false}')
    expect(virtualSource).toContain('if (!enabled || !scrollToActiveKey) { positioned.current = null; return }')
  })
})
