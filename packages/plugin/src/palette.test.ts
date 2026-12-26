/** 防回归：palette 经过真实 manifest 入口，不会作为未知 client 字段拒载；仅 RPC 的数据源无需 bundle。 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPluginManifest } from './loader'
let dir = ''
beforeEach(async () => { dir = await fs.mkdtemp(join(tmpdir(), 'fizz-palette-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })
async function manifest(client: unknown) {
  await fs.writeFile(join(dir, 'plugin.json'), JSON.stringify({ id: 'tools', name: '工具箱', version: '1.0.0', apiVersion: 1, entry: 'index.ts', activationEvents: ['onRpc'], client }))
  await fs.writeFile(join(dir, 'index.ts'), 'export default { apply() {} }')
}
describe('palette discovery', () => {
  it('只有动态数据源不要求 client.entry，也不会把它当作斜线命令', async () => {
    await manifest({ palette: [{ id: 'tools', title: '工具箱', rpc: 'palette.search' }] })
    const result = await readPluginManifest(dir)
    expect(result.manifest.client?.palette?.[0].rpc).toBe('palette.search')
    expect(result.clientFile).toBeUndefined()
    expect(result.manifest.client?.commands).toBeUndefined()
  })
  it('静态动作可指向自己的 tab；其他 placement 或丢失目标会拒载', async () => {
    const palette = [{ id: 'tools', title: '工具箱', items: [{ id: 'json', title: 'JSON', kind: 'action', action: { type: 'surface', surfaceId: 'viewer' } }] }]
    await fs.writeFile(join(dir, 'client.js'), '')
    await manifest({ entry: 'client.js', surfaces: [{ kind: 'view', id: 'viewer', title: '工具' }], palette })
    expect((await readPluginManifest(dir)).manifest.client?.palette?.[0].items?.[0].action).toEqual({ type: 'surface', surfaceId: 'viewer' })
    await manifest({ entry: 'client.js', surfaces: [{ kind: 'view', id: 'viewer', title: '工具', placement: 'settings' }], palette })
    await expect(readPluginManifest(dir)).rejects.toThrow('tab')
  })
  it('不允许树与动态源混用或重复 provider ID', async () => {
    await manifest({ palette: [{ id: 'tools', title: '工具箱', rpc: 'search', items: [] }] })
    await expect(readPluginManifest(dir)).rejects.toThrow('二选一')
    await manifest({ palette: [{ id: 'tools', title: '工具箱', rpc: 'search' }, { id: 'tools', title: '重复', items: [] }] })
    await expect(readPluginManifest(dir)).rejects.toThrow('重复')
  })
})
