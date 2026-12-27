/**
 * 防回归：插件 `client.fileOpeners` 声明在发现阶段校验并归一化。
 *
 * 打开器指错 `surfaceId`（或指向 sidebar 面）会导致用户双击文件后开出白屏/错位面板；
 * 扩展名不清洗会带前导点或大小写混杂，导致匹配永远落空。这些问题必须在 `plugin.json`
 * 发现期直接报错拒载，而不是留到用户点文件时才暴露。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPluginManifest } from './loader'

let baseDir = ''

beforeEach(async () => {
  baseDir = await fs.mkdtemp(join(tmpdir(), 'fizz-file-openers-'))
})

afterEach(async () => {
  await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {})
})

async function makePlugin(clientExtra: Record<string, unknown>): Promise<string> {
  const manifest = {
    id: 'ppt-viewer',
    name: 'PPT Viewer',
    version: '1.0.0',
    apiVersion: 1,
    entry: 'index.ts',
    client: {
      entry: 'client.js',
      surfaces: [
        { kind: 'view', id: 'viewer', title: '幻灯片预览', placement: 'tab' },
        { kind: 'view', id: 'nav', title: '导航', placement: 'sidebar' }
      ],
      ...clientExtra
    }
  }
  await fs.writeFile(join(baseDir, 'plugin.json'), JSON.stringify(manifest))
  await fs.writeFile(join(baseDir, 'index.ts'), 'export default { apply() {} }')
  await fs.writeFile(join(baseDir, 'client.js'), '')
  return baseDir
}

describe('client.fileOpeners manifest 校验', () => {
  it('保留嵌入文件预览声明，拒绝非布尔值', async () => {
    await makePlugin({ fileOpeners: [{ id: 'pdf', extensions: ['pdf'], surfaceId: 'viewer', preview: true }] })
    expect((await readPluginManifest(baseDir)).manifest.client?.fileOpeners?.[0]).toHaveProperty('preview', true)
    await makePlugin({ fileOpeners: [{ id: 'pdf', extensions: ['pdf'], surfaceId: 'viewer', preview: 'yes' }] })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('preview')
  })

  it('合法声明归一化扩展名、去重并保留 priority', async () => {
    const dir = await makePlugin({
      fileOpeners: [
        { id: 'slides', extensions: ['.PPTX', 'ppt', '.pptx', 'odp'], surfaceId: 'viewer', priority: 3.6 }
      ]
    })
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.client?.fileOpeners).toEqual([
      { id: 'slides', extensions: ['pptx', 'ppt', 'odp'], surfaceId: 'viewer', priority: 4 }
    ])
  })

  it('priority 缺省时不写该字段', async () => {
    const dir = await makePlugin({
      fileOpeners: [{ id: 'slides', extensions: ['pptx'], surfaceId: 'viewer' }]
    })
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.client?.fileOpeners?.[0]).not.toHaveProperty('priority')
  })

  it('拒绝指向不存在面或 sidebar 面的 surfaceId', async () => {
    await expect(makePlugin({
      fileOpeners: [{ id: 'a', extensions: ['pptx'], surfaceId: 'missing' }]
    })).resolves.toBeTruthy()
    await expect(readPluginManifest(baseDir)).rejects.toThrow('surfaceId')

    await makePlugin({
      fileOpeners: [{ id: 'b', extensions: ['pptx'], surfaceId: 'nav' }]
    })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('sidebar')
  })

  it('拒绝重复 id、空扩展名、非法扩展名与未知字段', async () => {
    await makePlugin({
      fileOpeners: [
        { id: 'dup', extensions: ['pptx'], surfaceId: 'viewer' },
        { id: 'dup', extensions: ['ppt'], surfaceId: 'viewer' }
      ]
    })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('重复')

    await makePlugin({ fileOpeners: [{ id: 'empty', extensions: [], surfaceId: 'viewer' }] })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('extensions')

    await makePlugin({ fileOpeners: [{ id: 'bad', extensions: ['../ppt'], surfaceId: 'viewer' }] })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('扩展名不合法')

    await makePlugin({
      fileOpeners: [{ id: 'extra', extensions: ['pptx'], surfaceId: 'viewer', openMode: 'tab' }]
    })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('未知字段')
  })

  it('桌面挂件只接受限定的窗口选项，不允许声明 URL 或窗口权限', async () => {
    const widget = { defaultSize: { width: 240, height: 128 }, clickThrough: 'auto', alwaysOnTop: false }
    const surface = { kind: 'view', id: 'clock', title: 'Clock', placement: 'desktop-widget', widget }
    const dir = await makePlugin({ surfaces: [surface] })
    expect((await readPluginManifest(dir)).manifest.client?.surfaces?.[0].widget).toEqual(widget)
    for (const invalid of [{ url: 'data:foo' }, { webPreferences: {} }, { draggable: 'yes' }, { defaultSize: { width: -1, height: 100 } }]) {
      await makePlugin({ surfaces: [{ ...surface, widget: invalid }] })
      await expect(readPluginManifest(dir)).rejects.toThrow('widget')
    }
  })

  it('保留状态栏左侧入口，非状态栏面不能指定左右位置', async () => {
    const item = { kind: 'view', id: 'metrics', title: '监控', placement: 'statusBar', statusBarSide: 'left' }
    const dir = await makePlugin({ surfaces: [item] })
    expect((await readPluginManifest(dir)).manifest.client?.surfaces?.[0]).toMatchObject(item)
    await makePlugin({ surfaces: [{ ...item, placement: 'tab' }] })
    await expect(readPluginManifest(dir)).rejects.toThrow('statusBarSide')
  })

  it.each(['settings', 'statusBar', 'overlay', 'desktop-widget'])('%s 面可以独立声明，但不能用于文件预览', async (placement) => {
    const surfaces = [{ kind: 'view', id: 'models', title: '模型', placement }]
    const dir = await makePlugin({ surfaces })
    expect((await readPluginManifest(dir)).manifest.client?.surfaces?.[0]?.placement).toBe(placement)
    await makePlugin({ surfaces, fileOpeners: [{ id: 'preview', extensions: ['ppt'], surfaceId: 'models' }] })
    await expect(readPluginManifest(dir)).rejects.toThrow('surfaceId')
  })

  it('placement 支持 sidePanel 供 fileOpeners 指向，但仍不能给 client.activity 用', async () => {
    const surfaces = [
      { kind: 'view', id: 'viewer', title: '幻灯片预览', placement: 'sidePanel' }
    ]
    await makePlugin({
      surfaces,
      fileOpeners: [{ id: 'slides', extensions: ['pptx'], surfaceId: 'viewer' }]
    })
    const { manifest } = await readPluginManifest(baseDir)
    expect(manifest.client?.surfaces?.[0]?.placement).toBe('sidePanel')
    expect(manifest.client?.fileOpeners).toHaveLength(1)

    await makePlugin({
      surfaces,
      activity: { title: '入口', surfaceId: 'viewer' }
    })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('sidebar')

    await makePlugin({
      surfaces: [{ kind: 'view', id: 'viewer', title: '面', placement: 'bottom' }]
    })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('placement')
  })
})
