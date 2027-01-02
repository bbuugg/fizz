/** 防回归：快捷功能保存必须现读目标工作区配置，不能用闭包缓存或缺失字段清掉 Git 目录映射。 */
import { describe, expect, it, vi } from 'vitest'
import { createEmptyWorkspaceConfig, type WorkspaceConfigSnapshot } from '@fizz/workspace/workspace-config'
import { saveQuickActionsConfig } from './quick-actions'

function fixture() {
  let snapshot: WorkspaceConfigSnapshot = { dir: '/workspace/.fizz', filePath: '/workspace/.fizz/workspace.json',
    config: { ...createEmptyWorkspaceConfig(), gitDirectoryMappings: [{ name: 'backend', path: 'apps/backend' }] } }
  const api = {
    getWorkspaceConfig: vi.fn(async (_id: string) => snapshot),
    saveWorkspaceConfig: vi.fn(async (_id: string, config: WorkspaceConfigSnapshot['config']) => ({ ...snapshot, config }))
  }
  return { api, replace: (next: WorkspaceConfigSnapshot['config']) => { snapshot = { ...snapshot, config: next } } }
}

describe('saveQuickActionsConfig', () => {
  it('保存快捷功能时保留服务端最新映射，不依赖创建回调时的缓存', async () => {
    const { api, replace } = fixture()
    const changes = { version: 1, quickActions: [{ id: 'q1', kind: 'command' as const, label: '检查', target: 'npm run typecheck' }], approvedCommands: ['git status'] }
    await saveQuickActionsConfig(api, 'w1', changes)
    expect(api.saveWorkspaceConfig).toHaveBeenLastCalledWith('w1', {
      ...changes, gitDirectoryMappings: [{ name: 'backend', path: 'apps/backend' }]
    })
    replace({ ...createEmptyWorkspaceConfig(), gitDirectoryMappings: [{ name: 'frontend', path: 'apps/frontend' }] })
    const saved = await saveQuickActionsConfig(api, 'w1', changes)
    expect(saved.config.gitDirectoryMappings).toEqual([{ name: 'frontend', path: 'apps/frontend' }])
    expect(api.getWorkspaceConfig).toHaveBeenNthCalledWith(2, 'w1')
  })

  it('读取失败时不以空映射覆盖原文件', async () => {
    const { api } = fixture()
    api.getWorkspaceConfig.mockRejectedValueOnce(new Error('offline'))
    await expect(saveQuickActionsConfig(api, 'w2', { version: 1, quickActions: [], approvedCommands: [] })).rejects.toThrow('offline')
    expect(api.saveWorkspaceConfig).not.toHaveBeenCalled()
  })
})
