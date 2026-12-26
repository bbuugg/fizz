/** 防回归：web 设置页的新增入口走页内按钮 / 行，不用手机顶栏的液态玻璃加号。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('设置页新增入口', () => {
  it('手机版公共按钮使用液态玻璃加号', () => {
    const source = read('./HeaderAddButton.tsx')
    expect(source).toContain("from '@fizz/ui/liquid-glass'")
    expect(source).toContain('tone="contrast"')
    expect(source).toContain('<Plus className="size-5" />')
  })

  it.each([
    ['ModelsTab.tsx', 'onClick={openAdd}'],
    ['SubagentsTab.tsx', "title={tr('新建子智能体')}"],
    ['AppearanceTab.tsx', 'onClick={handleCreate}'],
    ['McpTab.tsx', 'onClick={() => openMcpForm()}']
  ])('%s 新增入口在页内，不使用顶栏玻璃加号', (file, button) => {
    const source = read(file)
    expect(source).not.toContain('SettingsHeaderAddButton')
    expect(source).toContain(button)
  })
})
