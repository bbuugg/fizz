/**
 * 防回归：`plugin.json` 的静态文案词典 `i18n` 在发现期校验。
 * 只认 zh / en、普通 key 为点路径（命令树完整路径允许 /）、value 为字符串；写错应在发现期报错，而不是宿主 UI 静默回落。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPluginManifest } from './loader'

let baseDir = ''

beforeEach(async () => {
  baseDir = await fs.mkdtemp(join(tmpdir(), 'fizz-manifest-i18n-'))
})

afterEach(async () => {
  await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {})
})

async function writePlugin(i18n: unknown): Promise<string> {
  const manifest = {
    id: 'i18n-demo',
    name: '演示',
    version: '1.0.0',
    apiVersion: 1,
    entry: 'index.ts',
    ...(i18n !== undefined ? { i18n } : {})
  }
  await fs.writeFile(join(baseDir, 'plugin.json'), JSON.stringify(manifest))
  await fs.writeFile(join(baseDir, 'index.ts'), 'export default { apply() {} }')
  return baseDir
}

describe('manifest.i18n 校验', () => {
  it('接受 zh / en 词典并按原样保留', async () => {
    const i18n = {
      zh: { name: '演示插件' },
      en: { name: 'Demo Plugin', 'surface.main.title': 'Demo', 'settings.mode.options.auto': 'Auto' }
    }
    await writePlugin(i18n)
    const { manifest } = await readPluginManifest(baseDir)
    expect(manifest.i18n).toEqual(i18n)
  })

  it('接受命令面板嵌套条目的完整路径翻译键', async () => {
    const i18n = { en: {
      'palette.tools.item.development/json-formatter.title': 'JSON Formatter',
      'palette.tools.item.development/text/json.description': 'Format JSON',
    } }
    await writePlugin(i18n)
    expect((await readPluginManifest(baseDir)).manifest.i18n).toEqual(i18n)
  })

  it('拒绝非命令条目中的斜杠以及空路径段', async () => {
    await writePlugin({ en: { 'surface.main/title': 'Bad' } })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('key 不合法')
    await writePlugin({ en: { 'palette.tools.item.text//json.title': 'Bad' } })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('key 不合法')
  })

  it('拒绝未知语言、非对象词典、非法 key 与非字符串值', async () => {
    await writePlugin({ fr: { name: 'Démo' } })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('zh / en')

    await writePlugin({ en: 'oops' })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('必须是')

    await writePlugin({ en: { 'bad key!': 'x' } })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('key 不合法')

    await writePlugin({ en: { name: 42 } })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('必须是字符串')
  })
})
