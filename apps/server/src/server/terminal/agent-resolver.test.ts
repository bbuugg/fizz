/** 防止设置页检测到的路径与 PTY 启动不一致、禁用委派失效，以及密文随目录下发。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliAgentConfig } from '@fizz/workspace/terminal-agent'

const mock = vi.hoisted(() => ({
  data: { cliAgents: [] as Array<CliAgentConfig & { env?: Record<string, string> }> },
  find: vi.fn((command: string) => (command === 'missing' ? undefined : `/tools/${command}`))
}))
vi.mock('../state', () => ({
  markDirty: vi.fn(),
  store: {
    snapshot: () => mock.data,
    mutate: (fn: (data: typeof mock.data) => void) => fn(mock.data),
    flushCore: async () => {},
    encryptSecret: (s: string) => `sealed:${s}`,
    decryptSecret: (s: string) => s.slice(7)
  }
}))
vi.mock('./agent-discovery', () => ({
  findExecutable: mock.find,
  clearDiscovery: vi.fn(),
  expandHome: (s: string) => s
}))
import { configureCliAgent, listCliAgents, resolveCliLaunch, canDelegate } from './agent-resolver'

beforeEach(() => {
  mock.data.cliAgents = []
})

describe('CLI profiles', () => {
  it('保留多个同预设实例，按配置构造 argv；只回传 envKeys', async () => {
    const base = (await listCliAgents()).find((a) => a.id === 'opencode')!
    const config = { ...base, id: 'review', args: ['--model', 'a b'] }
    await configureCliAgent({ action: 'save', config, create: true, env: { TOOL_KEY: 'value' } })
    expect(mock.data.cliAgents[0]?.env).toEqual({ TOOL_KEY: 'sealed:value' })
    const list = await listCliAgents()
    expect(JSON.stringify(list)).not.toContain('value')
    expect(list.find((a) => a.id === 'review')).toMatchObject({ path: '/tools/opencode', envKeys: ['TOOL_KEY'] })
    expect(resolveCliLaunch('review', 'do it', true)).toMatchObject({
      command: '/tools/opencode',
      args: ['--model', 'a b', '--prompt', 'do it'],
      preset: 'opencode',
      env: { TOOL_KEY: 'value' }
    })
    expect(resolveCliLaunch('opencode', 'x').args).toEqual(['--prompt', 'x'])
    await expect(configureCliAgent({ action: 'save', config, create: true })).rejects.toThrow()
    await configureCliAgent({ action: 'save', config: { ...config, allowDelegation: false } })
    expect(canDelegate('review')).toBe(false)
    expect(() => resolveCliLaunch('review', 'x', true)).toThrow()
    expect(resolveCliLaunch('review').env).toMatchObject({
      TOOL_KEY: 'value',
      PATH: expect.stringContaining('tools')
    })
    await configureCliAgent({ action: 'toggle', id: 'review', enabled: false })
    expect(() => resolveCliLaunch('review')).toThrow()
  })

  it('显式命令失效不回落；恢复预设后重新解析', async () => {
    const base = (await listCliAgents())[0]!
    await configureCliAgent({ action: 'save', config: { ...base, command: 'missing', launchMode: 'custom' } })
    expect(() => resolveCliLaunch(base.id)).toThrow('missing')
    await configureCliAgent({ action: 'remove', id: base.id })
    expect(resolveCliLaunch(base.id).command).toBe('/tools/claude')
  })

  it('模板只替换参数内的占位符；终端输入不重复放到 argv', async () => {
    const base = (await listCliAgents())[0]!
    const config = { ...base, args: ['--task={prompt}'], promptMode: 'template' as const }
    await configureCliAgent({ action: 'save', config })
    expect(resolveCliLaunch(base.id, 'a $& b').args).toEqual(['--task=a $& b'])
    await configureCliAgent({ action: 'save', config: { ...base, promptMode: 'terminal-input' } })
    expect(resolveCliLaunch(base.id, 'text')).toMatchObject({ args: [], terminalInput: 'text' })
  })
})
