/** 防回归：视频扩展名全部走同一个嵌入插件，本地 HLS 不被误注册；宿主不再自带第二个播放器。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findFilePreview } from '../../../../packages/agent-kit/src/shared/lib/file-openers'
import { previewKindOf } from '../../../../packages/agent-kit/src/shared/lib/preview'
import type { PluginFileOpenerView } from '../../../../packages/contracts/src/agent-api'

const manifest = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8'))
const openers: PluginFileOpenerView[] = manifest.client.fileOpeners.map((opener: PluginFileOpenerView) => ({
  ...opener, pluginId: manifest.id, pluginName: manifest.name
}))

describe('video preview integration', () => {
  it('routes every built-in video format into an embedded player', () => {
    for (const ext of ['mp4', 'webm', 'ogv', 'mov', 'm4v', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg']) {
      expect(previewKindOf(`movie.${ext}`)).toBe('video')
      expect(findFilePreview(`dir/MOVIE.${ext.toUpperCase()}`, openers)?.surfaceId).toBe('player')
    }
    for (const name of ['live.m3u8', 'audio.mp3', 'image.png']) expect(findFilePreview(name, openers)).toBeUndefined()
    expect(manifest.activationEvents).toEqual([])
    expect(manifest.settings).toEqual([])
  })
  it('has no native video fallback in the shared file preview', () => {
    const source = readFileSync(new URL('../../../../packages/agent-kit/src/features/files/FileContentView.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('<video')
    expect(source).toContain('视频预览需要安装并启用视频播放器插件')
  })
})
