/** 防止侧栏改名、移动分组和已打开面板保存正文时彼此覆盖。 */
import { describe, expect, it, vi } from 'vitest'
import plugin from './index'

describe('请求元数据编辑', () => {
  it('仅改名和分组，重复确认不写盘，后续保存正文保留归属', async () => {
    const handlers: Record<string, (arg: unknown) => Promise<any>> = {}
    const writeJson = vi.fn()
    const emit = vi.fn()
    plugin.apply({
      storage: { readJson: vi.fn().mockResolvedValue({}), writeJson },
      rpc: { handle: (key: string, handler: typeof handlers[string]) => { handlers[key] = handler } },
      ws: { handle: vi.fn() }, stream: { emit },
      dataTransfer: { provide: vi.fn() }
    })
    const [group] = await handlers['group.save']({ name: 'A' })
    const content = { method: 'POST', url: 'http://api.ac.localhost', headers: [{ key: 'X-Test', value: '1' }], body: 'original' }
    const { id } = await handlers['request.save']({ request: { ...content, name: 'old' }, returnSaved: true })
    const edit = { id, name: 'new', groupId: group.id }
    const [updated] = await handlers['request.edit'](edit)
    expect(updated).toMatchObject({ ...edit, ...content })
    expect(emit).toHaveBeenLastCalledWith('data-changed', expect.objectContaining({ metadata: edit }))
    writeJson.mockClear()
    await handlers['request.edit'](edit)
    expect(writeJson).not.toHaveBeenCalled()
    const saved = await handlers['request.save']({ request: { ...content, id, body: 'changed' }, returnSaved: true })
    expect(saved).toMatchObject({ ...edit, body: 'changed' })
    const [ungrouped] = await handlers['request.edit']({ id, name: 'new' })
    expect(ungrouped.groupId).toBeUndefined()
  })
})
