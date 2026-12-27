/** 验证真实插件注册、作用域隔离、按动作审批与并发编辑，所有数据限于临时目录。 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppContext, PromptService, ToolsService, WorkspaceService } from '../../../../../packages/plugin/src'
import { wrapToolsWithApproval, type ToolApprovalDeps } from '../../../../../packages/agent/src/plugins'
import plugin from './index'

vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(), homedir: vi.fn()
}))

let root: string
const contexts: ReturnType<typeof createAppContext>[] = []
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'memory-tool-'))
  vi.mocked(homedir).mockReturnValue(root)
  await mkdir(join(root, 'project'))
})
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.dispose()
  await rm(root, { recursive: true, force: true })
})

function mount(deps: ToolApprovalDeps = {}, config = {}, remote = false) {
  const ctx = createAppContext('memory-tool-test')
  contexts.push(ctx)
  ctx.set('tools', new ToolsService(ctx))
  ctx.set('prompt', new PromptService(ctx))
  ctx.set('workspace', new WorkspaceService(ctx, { path: join(root, 'project'), name: 'test', remote }))
  ctx.plugin(plugin as unknown as Parameters<typeof ctx.plugin>[0], { projectDoc: false, ...config })
  const tools = wrapToolsWithApproval(ctx.tools.entries(), deps)
  const memory = tools.memory as { execute(input: unknown): Promise<unknown> }
  return {
    call: (action: string, params = {}) => memory.execute({ action, file: 'MEMORY.md', scope: 'global', ...params }),
    render: () => ctx.prompt.render()
  }
}

describe('memory', () => {
  it('同名文件分层保存，跨轮读取双层索引，并独立限制全局索引长度', async () => {
    const { call } = mount()
    await call('write', { content: '全局偏好' })
    await call('write', { scope: 'project', content: '项目约定' })
    const prompt = await mount({}, { globalMemoryMaxChars: 2 }).render()
    expect(prompt).toContain('全局记忆')
    expect(prompt).not.toContain('全局偏好')
    expect(prompt).toContain('项目约定')
    expect(await call('search', { query: '约定' })).toEqual([])
    expect(await call('list')).toEqual(['MEMORY.md'])
    expect(await call('read')).toMatchObject({ content: '全局偏好' })
    await call('delete')
    expect(await call('list')).toEqual([])
    expect(await call('read', { scope: 'project' })).toMatchObject({ content: '项目约定' })
  })

  it('只读模式允许查询，切到确认时逐次审批，无通道拒绝', async () => {
    let mode: 'readonly' | 'confirm' | 'full' = 'readonly'
    const requestConfirm = vi.fn(async () => false)
    const { call } = mount({ getPermissionMode: () => mode, requestConfirm })
    expect(await call('list')).toEqual([])
    expect(await call('write', { content: 'abc' })).toContain('read-only')
    mode = 'confirm'
    expect(await call('write', { content: 'abc' })).toContain('denied')
    expect(requestConfirm).toHaveBeenCalledTimes(1)
    expect(await mount({ permissionMode: 'confirm' }).call('delete')).toContain('no confirmation')
    mode = 'full'
    await call('write', { content: 'abc' })
    expect(await call('read')).toMatchObject({ content: 'abc' })
  })

  it('长文本仅末尾不同也不会共享审批记录', async () => {
    const commands: string[] = []
    const { call } = mount({ permissionMode: 'confirm', requestConfirm: async req => {
      commands.push(req.command)
      return false
    } })
    for (const suffix of ['A', 'B']) await call('write', { content: 'x'.repeat(400) + suffix })
    expect(new Set(commands).size).toBe(2)
  })

  it('全局禁写不影响项目，远端不能访问同名本地项目', async () => {
    const { call } = mount({}, { allowGlobalWrite: false })
    await expect(call('write', { content: 'x' })).rejects.toThrow('read-only')
    await call('write', { scope: 'project', content: 'local' })
    const remote = mount({}, {}, true)
    await expect(remote.call('read', { scope: 'project' })).rejects.toThrow('unavailable')
    expect(await remote.render()).toBe('')
  })

  it('拒绝路径越界和覆盖写，同文件并行编辑保留双方修改', async () => {
    const { call } = mount()
    await expect(call('write', { file: '../other.md', content: 'x' })).rejects.toThrow('filename')
    await call('write', { content: 'one two' })
    await expect(call('write', { content: 'x' })).rejects.toThrow('exists')
    await Promise.all([
      call('edit', { oldText: 'one', newText: '1' }),
      mount().call('edit', { oldText: 'two', newText: '2' })
    ])
    expect(await call('read')).toMatchObject({ content: '1 2' })
  })
})
