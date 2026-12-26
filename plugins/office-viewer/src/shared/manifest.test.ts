/** 防止插件清单失去嵌入能力后，Office 文件重新跳到独立 View，或误接管旧版格式。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findFilePreview } from '../../../../packages/agent-kit/src/shared/lib/file-openers'
import type { PluginFileOpenerView } from '../../../../packages/contracts/src/agent-api'

const manifest = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8'))
describe('Office embedded preview declaration', () => {
  it('routes all three modern formats into the same embedded surface', () => {
    const openers: PluginFileOpenerView[] = manifest.client.fileOpeners.map((opener: PluginFileOpenerView) => ({ ...opener, pluginId: manifest.id, pluginName: manifest.name }))
    for (const name of ['docs/Report.DOCX', 'sheet.xlsx', 'slides.pptx']) {
      expect(findFilePreview(name, openers)?.surfaceId).toBe('office-viewer')
    }
    for (const name of ['report.doc', 'sheet.xls', 'slides.ppt', 'macros.xlsm', 'a.pdf']) expect(findFilePreview(name, openers)).toBeUndefined()
    expect(manifest.client.surfaces.filter((surface: { id: string }) => surface.id === 'office-viewer')).toHaveLength(1)
  })
  it('needs no backend activation or document-conversion process', () => {
    expect(manifest.activationEvents).toEqual([])
    expect(manifest.runtime).toBe('host')
  })
})
