/** 防回归：启用自定义子智能体时，只提交 enabled 也必须保留服务端已存定义。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  getSubagentSettings: vi.fn(),
  saveSubagentSettings: vi.fn(),
  builtinSubagentViews: vi.fn()
}))

vi.mock('@/lib/server/state', () => ({
  domain: {
    getSubagentSettings: mock.getSubagentSettings,
    saveSubagentSettings: mock.saveSubagentSettings
  }
}))
vi.mock('@/lib/server/subagent-settings', () => ({
  builtinSubagentViews: mock.builtinSubagentViews
}))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: async (request: Request) => request.json()
}))

import { POST } from './route'

const customDefinition = {
  id: 'custom-ab12cd34',
  name: '文档核对',
  description: '核对文档与代码是否一致',
  tools: ['read']
}

const request = (body: unknown) => new Request('http://localhost/api/subagents', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body)
})

beforeEach(() => {
  vi.resetAllMocks()
  mock.getSubagentSettings.mockReturnValue({ enabled: [], definitions: [customDefinition] })
  mock.saveSubagentSettings.mockImplementation((patch) => ({
    enabled: patch.enabled ?? [],
    definitions: patch.definitions ?? [customDefinition]
  }))
  mock.builtinSubagentViews.mockReturnValue([])
})

describe('POST /api/subagents', () => {
  it('启用自定义子智能体时用已保存定义校验 id', async () => {
    const response = await POST(request({ enabled: ['custom-ab12cd34'] }))

    expect(mock.saveSubagentSettings).toHaveBeenCalledWith({ enabled: ['custom-ab12cd34'] })
    const result = await response.json() as { subagents: { enabled: string[] } }
    expect(result.subagents.enabled).toEqual(['custom-ab12cd34'])
  })
})
