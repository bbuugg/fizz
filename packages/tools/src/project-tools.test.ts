/** 防止已移除工具重新挂回助手；启停统一走 update_task_trigger 且不能丢掉 enabled=false。 */
import { describe, expect, it, vi } from 'vitest'
import { buildProjectTools, PROJECT_TOOLS, type ProjectToolsDeps } from './project-tools'

function deps(): ProjectToolsDeps {
  const unused = vi.fn((): never => { throw new Error('不应调用无关服务') })
  return {
    permissionMode: 'confirm', requestConfirm: vi.fn(async () => true),
    projects: {
      createProject: unused, removeProject: unused, createWorktree: unused,
      getDefaultProjectsRoot: unused, isInsideProjectsRoot: unused
    },
    domainApi: { listWorkspaces: () => [], getWorkspace: unused },
    triggers: {
      list: () => [{ id: 'task-1', workspaceId: 'workspace-1', name: '日报', prompt: '输出日报', cron: '0 9 * * *', enabled: true }],
      create: unused, remove: unused,
      update: vi.fn(async (input) => ({ id: input.id, workspaceId: 'workspace-1', name: '日报', cron: '0 9 * * *', enabled: input.enabled ?? true }))
    }
  }
}

async function run(instance: ProjectToolsDeps, input: unknown) {
  const entry = buildProjectTools(instance).update_task_trigger as unknown as {
    execute(input: unknown, options: { toolCallId: string }): Promise<string>
  }
  return entry.execute(input, { toolCallId: 'call-1' })
}

describe('助手项目工具精简与定时任务启停合并', () => {
  it('清单与实际工具一致，不暴露移除的四个工具', () => {
    const tools = buildProjectTools(deps())
    expect(Object.keys(tools).sort()).toEqual([...PROJECT_TOOLS].sort())
    for (const name of ['list_dirs', 'open_project', 'create_plugin', 'set_task_trigger_enabled']) {
      expect(tools).not.toHaveProperty(name)
    }
  })

  it.each([false, true])('仅传 enabled=%j 即可启停，保留原名称、需求与排程', async (enabled) => {
    const instance = deps()
    const result = JSON.parse(await run(instance, { id: 'task-1', enabled }))
    expect(instance.triggers.update).toHaveBeenCalledWith({ id: 'task-1', enabled })
    expect(instance.requestConfirm).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'update_task_trigger', command: expect.stringContaining(enabled ? 'Enable' : 'Disable')
    }))
    expect(result).toMatchObject({ ok: true, workspaceId: 'workspace-1', name: '日报', cron: '0 9 * * *', enabled })
  })

  it('仍可同时改内容与启停', async () => {
    const instance = deps()
    await run(instance, { id: 'task-1', name: ' 新名 ', prompt: ' 新需求 ', enabled: false })
    expect(instance.triggers.update).toHaveBeenCalledWith({ id: 'task-1', name: '新名', prompt: '新需求', enabled: false })
  })

  it('只读 / 拒绝 / 无审批通道均不修改任务', async () => {
    const readonly = deps()
    readonly.permissionMode = 'readonly'
    expect(await run(readonly, { id: 'task-1', enabled: false })).toContain('read-only')
    expect(readonly.triggers.update).not.toHaveBeenCalled()
    const refused = deps()
    refused.requestConfirm = vi.fn(async () => false)
    expect(await run(refused, { id: 'task-1', enabled: false })).toContain('user denied')
    expect(refused.triggers.update).not.toHaveBeenCalled()
    const noChannel = deps()
    delete noChannel.requestConfirm
    expect(await run(noChannel, { id: 'task-1', enabled: false })).toContain('requires user confirmation')
    expect(noChannel.triggers.update).not.toHaveBeenCalled()
  })
})
