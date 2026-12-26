/**
 * 防回归：文件扩展名与插件 fileOpeners 的匹配规则。
 * 大小写必须无关、优先级高的必须赢，且不能用路径里的目录点号误判扩展名。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { findFileOpener, findFilePreview, getFileOpeners, openerExtensionOf, setFileOpeners } from './file-openers'

const opener = (patch: Partial<PluginFileOpenerView>): PluginFileOpenerView => ({
  pluginId: 'p1',
  pluginName: 'P1',
  id: 'default',
  surfaceId: 'view',
  extensions: ['pptx'],
  priority: 0,
  ...patch
})

describe('openerExtensionOf', () => {
  it('按最后一个点取扩展名并忽略目录名与大小写', () => {
    expect(openerExtensionOf('docs.v2/Quarterly Report.PPTX')).toBe('pptx')
    expect(openerExtensionOf('src\\deep\\a.DOCX')).toBe('docx')
  })
  it('无扩展名或末尾是点时返回空串', () => {
    expect(openerExtensionOf('README')).toBe('')
    expect(openerExtensionOf('dir.with.dot/README')).toBe('')
    expect(openerExtensionOf('a.')).toBe('')
  })
})

describe('findFileOpener', () => {
  beforeEach(() => setFileOpeners([]))

  it('大小写无关匹配；无命中返回 undefined', () => {
    const list = [opener({})]
    expect(findFileOpener('demo.PpTx', list)?.pluginId).toBe('p1')
    expect(findFileOpener('demo.pdf', list)).toBeUndefined()
  })

  it('多插件命中时 priority 大者胜，同优先级取先声明者', () => {
    const low = opener({ pluginId: 'low', priority: 1 })
    const high = opener({ pluginId: 'high', priority: 5 })
    expect(findFileOpener('a.pptx', [low, high])?.pluginId).toBe('high')
    const first = opener({ pluginId: 'first', priority: 5 })
    const second = opener({ pluginId: 'second', priority: 5 })
    expect(findFileOpener('a.pptx', [first, second])?.pluginId).toBe('first')
  })

  it('仅嵌入模式参与文件预览，且遵守最终打开器优先级与启停状态', () => {
    const preview = opener({ preview: true })
    expect(findFilePreview('docs/A.PPTX', [preview])).toBe(preview)
    expect(findFilePreview('a.pptx', [preview, opener({ priority: 10 })])).toBeUndefined()
    setFileOpeners([preview])
    expect(findFilePreview('a.pptx')).toBe(preview)
    setFileOpeners([])
    expect(findFilePreview('a.pptx')).toBeUndefined()
  })

  it('模块 store 可同步读写，undefined 归一为空数组', () => {
    setFileOpeners([opener({})])
    expect(getFileOpeners()).toHaveLength(1)
    setFileOpeners(undefined)
    expect(getFileOpeners()).toEqual([])
  })
})
