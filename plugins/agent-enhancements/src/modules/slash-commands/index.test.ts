/** 防回归：/git-commit 的提示词边界（看 status/diff/log、只提交相关文件、不 push、英文提交信息）。 */
import { describe, expect, it } from 'vitest'
import { createAppContext, RpcService, WorkspaceService } from '@fizz/plugin'
import plugin, { GIT_COMMIT_PROMPT } from './index'

describe('slash-commands plugin', () => {
  it('compact 只请求宿主动作，不向模型发送斜线命令', async () => {
    const ctx = createAppContext()
    const rpc = new RpcService(ctx)
    ctx.set('rpc', rpc)
    await ctx.plugin(plugin).ready
    expect(await rpc.invoke('compact', {})).toEqual({ action: 'compactConversation' })
    await ctx.dispose()
  })

  it('returns the git commit prompt for the commit command', async () => {
    const ctx = createAppContext()
    const rpc = new RpcService(ctx)
    ctx.set('rpc', rpc)
    ctx.set('workspace', new WorkspaceService(ctx, { path: '/tmp/project' }))
    ctx.plugin(plugin)
    const result = await rpc.invoke('commit', {}) as { sendText?: string }
    expect(result.sendText).toBe(GIT_COMMIT_PROMPT)
    expect(result.sendText).toContain('git status')
    expect(result.sendText).toContain('git log')
    expect(result.sendText).toContain('Generate the commit message from the changes')
    expect(result.sendText).toContain('Do not push')
    await ctx.dispose()
  })

  it('rejects a virtual workspace without a disk directory', async () => {
    const ctx = createAppContext()
    const rpc = new RpcService(ctx)
    ctx.set('rpc', rpc)
    ctx.set('workspace', new WorkspaceService(ctx, { path: '' }))
    ctx.plugin(plugin)
    await expect(rpc.invoke('commit', {})).rejects.toThrow('先选一个有磁盘目录的项目')
    await ctx.dispose()
  })
})
