/** 防回归：同一插件版本按需下载与去重；失败可重试，环依赖、更新和卸载不执行陈旧代码。 */
import { expect, it, vi } from 'vitest'
import type { PluginClientChunkManifest } from '@fizz/contracts/agent-api'
import { createPluginChunkLoader } from './plugin-chunks'

function setup(files: Record<string, { code: string; imports?: string[] }>) {
  const manifest: PluginClientChunkManifest = {
    version: 1, entry: 'client-chunks/entry.js', entrySha256: '',
    chunks: Object.entries(files).map(([file, item]) => ({
      file: `client-chunks/${file}.js`, imports: (item.imports ?? []).map(dep => `client-chunks/${dep}.js`),
      bytes: item.code.length, sha256: ''
    }))
  }
  const fetchChunk = vi.fn(async (file: string, _rev: string) => ({ code: files[file.slice(14, -3)]!.code, rev: 'v1' }))
  let active = true
  const load = createPluginChunkLoader({ manifest, rev: 'v1', fetchChunk, host: { ui: { Button: 'button' }, icons: {} }, active: () => active })
  return { load, fetchChunk, deactivate: () => { active = false } }
}

it('静态依赖先加载，动态依赖直到使用才获取，重复并发请求只执行一次', async () => {
  const { load, fetchChunk } = setup({
    entry: { code: `exports.button = require('@fizz/ui/button').Button; exports.shared = require('./shared.js').value; exports.open = () => __FIZZ_IMPORT__('./heavy.js');`, imports: ['shared'] },
    shared: { code: 'exports.value = 7;' },
    heavy: { code: 'exports.answer = 42;' }
  })
  const [first, second] = await Promise.all([load('client-chunks/entry.js'), load('client-chunks/entry.js')]) as Array<{ button: string; shared: number; open: () => Promise<unknown> }>
  expect(first).toBe(second)
  expect(first).toMatchObject({ button: 'button', shared: 7 })
  expect(fetchChunk).toHaveBeenCalledTimes(2)
  const [heavy, same] = await Promise.all([first!.open(), first!.open()])
  expect(heavy).toEqual({ answer: 42 })
  expect(heavy).toBe(same)
  expect(fetchChunk).toHaveBeenCalledTimes(3)
})

it('下载失败清除失败缓存，下一次可重试', async () => {
  const { load, fetchChunk } = setup({ entry: { code: 'exports.value = 1;' } })
  fetchChunk.mockRejectedValueOnce(new Error('offline'))
  await expect(load('client-chunks/entry.js')).rejects.toThrow('offline')
  await expect(load('client-chunks/entry.js')).resolves.toEqual({ value: 1 })
  expect(fetchChunk).toHaveBeenCalledTimes(2)
})

it('静态环依赖共享尚未完成的 exports，不产生网络死锁', async () => {
  const { load } = setup({
    entry: { code: `exports.first = 1; exports.other = require('./other.js').value;`, imports: ['other'] },
    other: { code: `exports.value = require('./entry.js').first + 1;`, imports: ['entry'] }
  })
  await expect(load('client-chunks/entry.js')).resolves.toEqual({ first: 1, other: 2 })
})

it('版本不匹配拒绝执行，卸载后的延迟 import 同样拒绝', async () => {
  const { load, fetchChunk, deactivate } = setup({ entry: { code: 'throw new Error("must not execute")' } })
  fetchChunk.mockResolvedValueOnce({ code: 'throw new Error("must not execute")', rev: 'v2' })
  await expect(load('client-chunks/entry.js')).rejects.toThrow('插件版本已变更')
  deactivate()
  await expect(load('client-chunks/entry.js')).rejects.toThrow('插件已卸载')
  expect(fetchChunk).toHaveBeenCalledTimes(1)
})

it('拒绝不在清单内的相对路径和 URL，不触发请求', () => {
  const { load, fetchChunk } = setup({ entry: { code: '' } })
  expect(() => load('../secret.js')).toThrow('清单')
  expect(() => load('https://example.com/code.js')).toThrow('清单')
  expect(fetchChunk).not.toHaveBeenCalled()
})
