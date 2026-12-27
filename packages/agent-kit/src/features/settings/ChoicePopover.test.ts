/** 防回归：短单选设置统一用行内弹出菜单，不再为选择单个选项跳二级页面。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('设置单选弹出层', () => {
  it('公共组件带列表语义与勾选态', () => {
    const source = read('../../../../ui/src/settings-choice-popover.tsx')
    expect(source).toContain('aria-haspopup="listbox"')
    expect(source).toContain('role="listbox"')
    expect(source).toContain('aria-selected={selected}')
    expect(source).toContain('disabled?: boolean')
    expect(source).toContain('<Check aria-hidden')
  })

  it.each(['speech-local', 'tts-local'])('%s 模型、下载源和音色复用设置单选行', (plugin) => {
    const source = read(`../../../../../plugins/${plugin}/src/client/index.tsx`)
    expect(source.match(/<SettingsChoicePopover/g)).toHaveLength(plugin === 'tts-local' ? 3 : 2)
    expect(source).not.toContain('SettingsChoiceList')
    expect(source).toContain('models.select')
    expect(source).toContain('pendingDelete !== null')
  })

  it('外观的明暗与标签样式改用弹出层，外观子页只保留主题清单', () => {
    const source = read('./AppearanceTab.tsx')
    expect(source).toContain("title={tr('明暗')}")
    expect(source).toContain("title={tr('标签样式')}")
    expect(source).toContain('<SettingsChoicePopover')
    expect(source).not.toContain("openSubpage('themes', { title: tr('外观') })")
  })

  it('会话标题生成模型使用统一 ModelPicker，不再有 title 子页', () => {
    const source = read('./ModelsTab.tsx')
    expect(source).toContain("title={tr('会话标题生成模型')}")
    expect(source).toContain('<ModelPicker')
    expect(source).not.toContain("openSubpage('title'")
    expect(source).not.toContain("view === 'title'")
  })
})
