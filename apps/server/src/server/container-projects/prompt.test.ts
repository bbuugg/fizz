/** 防回归：统一插件的容器提示词只渲染白名单段，禁用插件不挂载，单个失败不阻断其它插件。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginDescriptor } from '@fizz/plugin'

const mocks = vi.hoisted(() => ({ runtime: vi.fn(), warn: vi.fn() }))
vi.mock('../plugin-runtime', () => ({ getPluginRuntime: mocks.runtime }))
vi.mock('../state', () => ({ domain: { getLanguage: () => 'zh' } }))
vi.mock('@fizz/workspace', () => ({ appLog: { warn: mocks.warn } }))
import { renderContainerPluginPrompt } from './prompt'

const descriptor = (id: string, containerPrompt?: boolean | string[], enabled = true) => ({
  id, enabled, manifest: { containerPrompt }
}) as PluginDescriptor
const workspace = { workspacePath: '/host/project', workspaceName: 'Project' }

beforeEach(() => { vi.resetAllMocks() })

describe('容器插件提示词', () => {
  it('只向运行时请求白名单段，保留其它插件的全部段声明', async () => {
    const render = vi.fn().mockResolvedValueOnce('  项目规则  ').mockResolvedValueOnce('其它插件')
    mocks.runtime.mockResolvedValue({ prompt: { render } })
    expect(await renderContainerPluginPrompt({ ...workspace, descriptors: [
      descriptor('agent-enhancements', ['project-doc', 'memory-index']), descriptor('other', true),
      descriptor('disabled', true, false), descriptor('undeclared')
    ] })).toBe('项目规则\n\n其它插件')
    expect(mocks.runtime).toHaveBeenCalledTimes(2)
    expect(render).toHaveBeenNthCalledWith(1, '\n\n', ['project-doc', 'memory-index'])
    expect(render).toHaveBeenNthCalledWith(2, '\n\n', undefined)
  })

  it('空白名单不回退成全部段，也不把空段拼进正文', async () => {
    const render = vi.fn().mockResolvedValue('')
    mocks.runtime.mockResolvedValue({ prompt: { render } })
    expect(await renderContainerPluginPrompt({ ...workspace, descriptors: [descriptor('none', [])] })).toBe('')
    expect(render).toHaveBeenCalledWith('\n\n', [])
  })

  it('单个插件失败后仍渲染后续插件', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      mocks.runtime.mockRejectedValueOnce(new Error('broken')).mockResolvedValueOnce({ prompt: { render: async () => '正常规则' } })
      expect(await renderContainerPluginPrompt({ ...workspace, descriptors: [descriptor('broken', true), descriptor('ok', true)] })).toBe('正常规则')
      expect(mocks.warn).toHaveBeenCalledWith('container', expect.stringContaining('broken'), expect.stringContaining('broken'))
    } finally { warning.mockRestore() }
  })
})
