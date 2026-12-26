/** 防止旧版本覆盖新版、停用后复活、失败更新提前销毁可用模块。 */
import { describe, expect, it, vi } from 'vitest'
import { ClientModules } from './client-modules'

function fixture() {
  const dispose = vi.fn()
  const store = new ClientModules<string>(dispose, () => {})
  const load = (rev: string, work = async () => rev) => store.load('demo', rev, work)
  return { dispose, store, load }
}

describe('插件前端代次', () => {
  it('合并同版本请求，迟到的旧模块不能覆盖新版', async () => {
    const { load, store, dispose } = fixture()
    let finish!: (value: string) => void
    const old = load('1', () => new Promise(resolve => { finish = resolve }))
    const duplicate = load('1')
    await load('2')
    finish('1')
    expect((await Promise.allSettled([old, duplicate])).map(r => r.status)).toEqual(['rejected', 'rejected'])
    expect(store.get('demo')?.module).toBe('2')
    expect(dispose).toHaveBeenCalledWith('1')
  })
  it('卸载包括尚未首次提交的插件', async () => {
    const { load, store } = fixture()
    const pending = load('1')
    store.retain(new Set())
    await expect(pending).rejects.toThrow()
    expect(store.get('demo')).toBeUndefined()
  })
  it('新版本失败保留旧版本', async () => {
    const { load, store, dispose } = fixture()
    await load('1')
    await expect(load('2', async () => { throw Error('bad') })).rejects.toThrow('bad')
    expect(store.get('demo')?.rev).toBe('1')
    expect(dispose).not.toHaveBeenCalled()
  })
})
