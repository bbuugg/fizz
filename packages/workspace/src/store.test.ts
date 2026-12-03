/** 防回归：旧 ACP 自动记住策略必须从磁盘迁移清除，保留预设、旧类型与其他启动配置。 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JsonStore } from './store'
import { AgentDomain } from './domain'

let dir: string
let store: JsonStore | undefined
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fizz-acp-migration-')); store = undefined })
afterEach(async () => { await store?.flush(); await rm(dir, { recursive: true, force: true }) })

describe('ACP 配置兼容', () => {
  it('旧客户端传来的 allowStrategy 不能重新落盘；编辑仍保留旧 pi 类型', async () => {
    store = await JsonStore.open(dir)
    const domain = new AgentDomain(store)
    const legacyInput = { name: 'Pi', command: 'wrapper', type: 'pi' as const, allowStrategy: 'always' }
    const created = domain.saveAcpAgent(legacyInput)
    expect(created).not.toHaveProperty('allowStrategy')
    const updated = domain.saveAcpAgent({ id: created.id, name: 'Pi renamed', command: 'wrapper' })
    expect(updated.type).toBe('pi')
    expect(updated).not.toHaveProperty('allowStrategy')
    await store.flush()
    store = await JsonStore.open(dir)
    expect(store.snapshot().acpAgents[0]).not.toHaveProperty('allowStrategy')
  })
})

/**
 * 防回归：内置插件「上下文注入」的 id 从 `system-prompt` 改成 `context-injection`，
 * 而 id 是启停状态与设置项取值的主键 —— 读盘时不搬旧键的话，用户填好的提示词正文、
 * 勾掉的开关会静默消失（插件回到出厂默认，且界面上看不出「丢过东西」）。
 */
describe('插件 id 改名迁移', () => {
  const LEGACY = 'system-prompt'
  const CURRENT = 'context-injection'

  /** 直接落一份「旧代码写的」数据文件：这些键只有老版本会写 */
  async function seedLegacy(raw: Record<string, unknown>): Promise<void> {
    await writeFile(join(dir, 'agent-core.json'), JSON.stringify(raw), 'utf8')
  }

  it('设置项取值、密钥、项目与全局的启停状态都搬到新 id', async () => {
    await seedLegacy({
      version: 4,
      pluginValues: { [LEGACY]: { prompt: '始终用中文回答' } },
      pluginSecrets: { [LEGACY]: { token: 'enc:v1:a:b:c' } },
      pluginSettings: { ws1: { disabled: [LEGACY, 'other'] } },
      globalPluginSettings: { disabled: [LEGACY] }
    })
    store = await JsonStore.open(dir)
    const data = store.snapshot()
    expect(data.pluginValues[CURRENT]).toEqual({ prompt: '始终用中文回答' })
    expect(data.pluginValues).not.toHaveProperty(LEGACY)
    expect(data.pluginSecrets[CURRENT]).toEqual({ token: 'enc:v1:a:b:c' })
    expect(data.pluginSecrets).not.toHaveProperty(LEGACY)
    expect(data.pluginSettings.ws1.disabled).toEqual([CURRENT, 'other'])
    expect(data.globalPluginSettings.disabled).toEqual([CURRENT])
  })

  it('新 id 已经有值时以新值为准，旧键丢掉且启停清单不重复', async () => {
    await seedLegacy({
      version: 4,
      pluginValues: { [LEGACY]: { prompt: '旧的' }, [CURRENT]: { prompt: '新的' } },
      pluginSettings: { ws1: { disabled: [LEGACY, CURRENT] } }
    })
    store = await JsonStore.open(dir)
    const data = store.snapshot()
    expect(data.pluginValues[CURRENT]).toEqual({ prompt: '新的' })
    expect(data.pluginValues).not.toHaveProperty(LEGACY)
    expect(data.pluginSettings.ws1.disabled).toEqual([CURRENT])
  })

  it('落盘再读回仍然只有新 id（迁移是幂等的，不会每次打开都改出新东西）', async () => {
    await seedLegacy({ version: 4, pluginValues: { [LEGACY]: { prompt: '始终用中文回答' } } })
    store = await JsonStore.open(dir)
    await store.flush()
    store = await JsonStore.open(dir)
    expect(store.snapshot().pluginValues).toEqual({ [CURRENT]: { prompt: '始终用中文回答' } })
  })
})
