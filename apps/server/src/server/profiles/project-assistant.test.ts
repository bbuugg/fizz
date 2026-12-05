/** 防止配置工具只导出却没挂到 AI 助手，或挂载时漏传实时权限与审批回调。 */
import { describe, expect, it, vi } from 'vitest'
import type { ToolSet } from 'ai'
import { HOST_SCRIPT_TOOLS, SUBAGENT_TOOLS } from '@fizz/tools'
import { buildProjectAssistantAssembly, type ProjectAssistantServices } from './project-assistant'

const { mount } = vi.hoisted(() => ({
  mount: vi.fn((_id: string, _tools: ToolSet, _metadata: unknown) => ({}))
}))
vi.mock('@fizz/agent', () => ({ rawToolsPlugin: mount }))

describe('项目助手工具装配', () => {
  it('实际挂载 CRUD，读写使用注入服务，实时权限变化与审批均生效', async () => {
    const unused = vi.fn((): never => { throw new Error('不应调用无关服务') })
    let mode: 'full' | 'readonly' | 'confirm' = 'confirm'
    const save = vi.fn(() => ({ enabled: [] }))
    const requestConfirm = vi.fn(async () => true)
    const services: ProjectAssistantServices = {
      projects: {
        createProject: unused, removeProject: unused, createWorktree: unused,
        getDefaultProjectsRoot: unused, isInsideProjectsRoot: unused
      },
      domainApi: { listWorkspaces: unused, getWorkspace: unused },
      triggers: { create: unused, list: unused, update: unused, remove: unused },
      models: { list: unused, save: unused, remove: unused, probe: unused },
      mcp: { list: unused, save: unused, remove: unused, probe: unused },
      hostScripts: {
        list: () => [], listGroups: () => [], save: unused, remove: unused,
        saveGroup: unused, removeGroup: unused
      },
      acp: { list: unused, save: unused, remove: unused, detect: unused, probeModels: unused },
      subagents: {
        get: () => ({ enabled: [] }), save, listModels: () => [],
        builtins: () => [{ id: 'explorer', name: '侦察', description: '只读查找', tools: ['read'], overridden: false }]
      },
      listWorkspaces: () => [], defaultProjectsRoot: '/unused-projects',
      permissionMode: 'confirm', getPermissionMode: () => mode, requestConfirm
    }
    buildProjectAssistantAssembly(services)
    const tools = mount.mock.calls.at(-1)?.[1]
    expect(tools).toBeDefined()
    for (const name of HOST_SCRIPT_TOOLS) expect(tools).toHaveProperty(name)
    for (const name of SUBAGENT_TOOLS) expect(tools).toHaveProperty(name)
    expect(tools).not.toHaveProperty('agent-explorer')
    expect(tools).not.toHaveProperty('read')
    for (const name of ['list_dirs', 'open_project', 'create_plugin', 'set_task_trigger_enabled']) {
      expect(tools).not.toHaveProperty(name)
    }
    expect(tools?.run_command.description).toContain('without workspace boundary checks')

    const update = tools?.update_subagent as unknown as {
      execute(input: unknown, options: { toolCallId: string }): Promise<string>
    }
    await update.execute({ id: 'explorer', enabled: true }, { toolCallId: 'test-1' })
    expect(requestConfirm).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'update_subagent', toolCallId: 'test-1' }))
    expect(save).toHaveBeenCalledWith({ enabled: ['explorer'] })
    mode = 'readonly'
    expect(await update.execute({ id: 'explorer', enabled: true }, { toolCallId: 'test-2' })).toContain('read-only')
    expect(save).toHaveBeenCalledOnce()
    mode = 'full'
    await update.execute({ id: 'explorer', enabled: true }, { toolCallId: 'test-3' })
    expect(save).toHaveBeenCalledTimes(2)
    expect(requestConfirm).toHaveBeenCalledOnce()
    expect(unused).not.toHaveBeenCalled()
  })

  it('将主机脚本库工具接到注入服务，并沿用实时权限与审批闸', async () => {
    const unused = vi.fn((): never => { throw new Error('不应调用无关服务') })
    const saveScript = vi.fn(() => [{
      id: 'host-script-1', name: '检查服务', content: 'systemctl status nginx', createdAt: 1, updatedAt: 2
    }])
    let mode: 'full' | 'readonly' | 'confirm' = 'confirm'
    const requestConfirm = vi.fn(async () => true)
    const services: ProjectAssistantServices = {
      projects: {
        createProject: unused, removeProject: unused, createWorktree: unused,
        getDefaultProjectsRoot: unused, isInsideProjectsRoot: unused
      },
      domainApi: { listWorkspaces: unused, getWorkspace: unused },
      triggers: { create: unused, list: unused, update: unused, remove: unused },
      models: { list: unused, save: unused, remove: unused, probe: unused },
      mcp: { list: unused, save: unused, remove: unused, probe: unused },
      hostScripts: {
        list: () => [], listGroups: () => [], save: saveScript, remove: unused,
        saveGroup: unused, removeGroup: unused
      },
      acp: { list: unused, save: unused, remove: unused, detect: unused, probeModels: unused },
      subagents: {
        get: () => ({ enabled: [] }), save: unused, listModels: () => [], builtins: () => []
      },
      listWorkspaces: () => [], defaultProjectsRoot: '/unused-projects',
      permissionMode: 'confirm', getPermissionMode: () => mode, requestConfirm
    }
    buildProjectAssistantAssembly(services)
    const tools = mount.mock.calls.at(-1)?.[1]
    const create = tools?.create_host_script as unknown as {
      execute(input: unknown, options: { toolCallId: string }): Promise<string>
    }

    await create.execute({ name: '检查服务', content: 'systemctl status nginx' }, { toolCallId: 'script-1' })
    expect(saveScript).toHaveBeenCalledWith({ name: '检查服务', content: 'systemctl status nginx' })
    expect(requestConfirm).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'create_host_script', toolCallId: 'script-1'
    }))

    mode = 'readonly'
    expect(await create.execute({ name: '不应保存', content: 'echo no' }, { toolCallId: 'script-2' })).toContain('read-only')
    expect(saveScript).toHaveBeenCalledOnce()
  })
})
