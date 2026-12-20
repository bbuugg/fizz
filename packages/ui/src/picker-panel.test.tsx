/** 防回归：cmdk 逻辑高亮离开滚动窗口后仍有相邻项，键盘导航不被虚拟窗口截断。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Command, CommandItem } from './command'
import { VirtualPickerList } from './picker-panel'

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
})
