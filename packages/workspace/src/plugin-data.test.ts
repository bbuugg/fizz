/** 防回归：仅清设置 / 仅清密钥互不影响，且不清其他插件或启停记录；旧卸载调用仍清两者。 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentDomain } from './domain'
import { JsonStore } from './store'
let dir: string
let store: JsonStore
let domain: AgentDomain
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fizz-plugin-clear-'))
  store = await JsonStore.open(dir)
  domain = new AgentDomain(store)
  for (const id of ['one', 'two']) domain.savePluginValues(id, { url: 'example', token: 'secret' }, ['token'])
})
afterEach(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }) })
describe('selective plugin data cleanup', () => {
  it('仅清设置保留加密凭据和其他插件', () => {
    domain.deletePluginValues('one', { settings: true, secrets: false })
    expect(domain.resolvePluginConfigValues('one')).toEqual({ token: 'secret' })
    expect(domain.resolvePluginConfigValues('two')).toEqual({ url: 'example', token: 'secret' })
  })
  it('仅清密钥保留普通设置，默认调用仍兼容卸载全清', () => {
    domain.deletePluginValues('one', { settings: false, secrets: true })
    expect(domain.resolvePluginConfigValues('one')).toEqual({ url: 'example' })
    domain.deletePluginValues('two')
    expect(domain.resolvePluginConfigValues('two')).toEqual({})
  })
  it('没有选配置类别时不改变配置，清理结果持久化', async () => {
    domain.deletePluginValues('one', { settings: false, secrets: false })
    expect(domain.resolvePluginConfigValues('one')).toEqual({ url: 'example', token: 'secret' })
    domain.deletePluginValues('one', { settings: true, secrets: false })
    await store.flush()
    const reopened = new AgentDomain(await JsonStore.open(dir))
    expect(reopened.resolvePluginConfigValues('one')).toEqual({ token: 'secret' })
  })
})
