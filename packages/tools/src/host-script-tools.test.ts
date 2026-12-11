/**
 * 防回归：全局 AI 助手管理的是主机脚本库，不执行脚本；列表不把命令正文铺进上下文，
 * 明确读取才返回正文，所有变更仍受实时权限档和确认闸控制。
 */
import { describe, expect, it, vi } from 'vitest'
import type { ScriptEntry } from '@fizz/contracts/types'
import { buildHostScriptTools, HOST_SCRIPT_TOOLS, type HostScriptToolsDeps } from './host-script-tools'

function script(overrides: Partial<ScriptEntry> = {}): ScriptEntry {
  return {
    id: 'script-1', name: '检查服务', content: 'systemctl status nginx',
    description: '查看 nginx 状态', groupId: 'group-1', createdAt: 10, updatedAt: 20,
    ...overrides
  }
}

function deps(): HostScriptToolsDeps {
  let scripts = [script()]
  let groups = [{ id: 'group-1', name: '运维', createdAt: 1 }]
  return {
    permissionMode: 'confirm',
    requestConfirm: vi.fn(async () => true),
    scripts: {
      list: () => scripts,
      listGroups: () => groups,
      save: vi.fn((input) => {
        if (input.id) scripts = scripts.map((item) => item.id === input.id ? { ...item, ...input } : item)
        else scripts = [...scripts, { ...script(), ...input, id: 'script-new', name: input.name ?? '未命名脚本', content: input.content ?? '' }]
        return scripts
      }),
      remove: vi.fn((id) => {
        scripts = scripts.filter((item) => item.id !== id)
        return scripts
      }),
      saveGroup: vi.fn((input) => {
        if (input.id) groups = groups.map((item) => item.id === input.id ? { ...item, name: input.name } : item)
        else groups = [...groups, { id: 'group-new', name: input.name, createdAt: 2 }]
        return groups
      }),
      removeGroup: vi.fn((id, deleteScripts = false) => {
        groups = groups.filter((item) => item.id !== id)
        scripts = deleteScripts
          ? scripts.filter((item) => item.groupId !== id)
          : scripts.map((item) => item.groupId === id ? { ...item, groupId: undefined } : item)
        return { groups, scripts }
      })
    }
  }
}

function toolCall(instance: HostScriptToolsDeps, name: string) {
  const item = buildHostScriptTools(instance)[name]
  if (!item) throw new Error(`缺少工具 ${name}`)
  return item as unknown as { execute(input: unknown, options: { toolCallId: string }): Promise<string> }
}

const call = { toolCallId: 'test-call' }

describe('主机脚本管理工具', () => {
  it('工具清单与实际工具一致，并且全部只管理脚本配置', () => {
    const tools = buildHostScriptTools(deps())
    expect(Object.keys(tools).sort()).toEqual([...HOST_SCRIPT_TOOLS].sort())
    expect(tools).not.toHaveProperty('execute_host_script')
  })

  it('脚本列表仅返回元数据；按 id 读取才返回命令正文', async () => {
    const instance = deps()
    const listed = await toolCall(instance, 'list_host_scripts').execute({}, call)
    expect(listed).toContain('检查服务')
    expect(listed).not.toContain('systemctl status nginx')

    const full = await toolCall(instance, 'get_host_script').execute({ id: 'script-1' }, call)
    expect(JSON.parse(full)).toMatchObject({ content: 'systemctl status nginx', id: 'script-1' })
  })

  it('更新只改显式字段，保留正文和分组；groupId=null 才取消分组', async () => {
    const instance = deps()
    await toolCall(instance, 'update_host_script').execute({ id: 'script-1', name: '重命名' }, call)
    expect(instance.scripts.save).toHaveBeenLastCalledWith({ id: 'script-1', name: '重命名' })
    await toolCall(instance, 'update_host_script').execute({ id: 'script-1', groupId: null }, call)
    expect(instance.scripts.save).toHaveBeenLastCalledWith({ id: 'script-1', groupId: undefined })
  })

  it('readonly、用户拒绝或没有审批通道时都不写入', async () => {
    const readonly = deps()
    readonly.permissionMode = 'readonly'
    expect(await toolCall(readonly, 'delete_host_script').execute({ id: 'script-1' }, call)).toContain('read-only')
    expect(readonly.scripts.remove).not.toHaveBeenCalled()

    const refused = deps()
    refused.requestConfirm = vi.fn(async () => false)
    expect(await toolCall(refused, 'create_host_script').execute({ name: '新脚本', content: 'echo ok' }, call)).toContain('user denied')
    expect(refused.scripts.save).not.toHaveBeenCalled()

    const noChannel = deps()
    delete noChannel.requestConfirm
    expect(await toolCall(noChannel, 'delete_host_script_group').execute({ id: 'group-1' }, call)).toContain('requires user confirmation')
    expect(noChannel.scripts.removeGroup).not.toHaveBeenCalled()
  })

  it('删除分组默认保留脚本并取消归属；显式 deleteScripts 才会连同脚本删除', async () => {
    const instance = deps()
    await toolCall(instance, 'delete_host_script_group').execute({ id: 'group-1' }, call)
    expect(instance.scripts.removeGroup).toHaveBeenLastCalledWith('group-1', false)
    const deleteContents = deps()
    await toolCall(deleteContents, 'delete_host_script_group').execute({ id: 'group-1', deleteScripts: true }, call)
    expect(deleteContents.scripts.removeGroup).toHaveBeenLastCalledWith('group-1', true)
  })
})
