/**
 * 主机脚本库管理工具：只读写全局保存的脚本与分组，不连接主机或执行脚本。
 * 仅挂全局侧边 AI 助手；变更沿用全局配置工具的权限档与审批口径。
 */
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import type { ScriptEntry, ScriptGroup, ScriptGroupInput, ScriptInput } from '@fizz/contracts/types'
import { guardMutation, type MutationGuardDeps } from './project-tools'

export interface HostScriptToolsDeps extends MutationGuardDeps {
  scripts: {
    list(): ScriptEntry[]
    listGroups(): ScriptGroup[]
    save(input: ScriptInput): ScriptEntry[]
    remove(id: string): ScriptEntry[]
    saveGroup(input: ScriptGroupInput): ScriptGroup[]
    removeGroup(id: string, deleteScripts?: boolean): { groups: ScriptGroup[]; scripts: ScriptEntry[] }
  }
}

export const HOST_SCRIPT_TOOLS = [
  'list_host_scripts', 'get_host_script', 'create_host_script', 'update_host_script',
  'delete_host_script', 'list_host_script_groups', 'save_host_script_group', 'delete_host_script_group'
] as const

/** 列表只暴露脚本元数据；正文通过 get_host_script 按 id 显式读取。 */
export function summarizeHostScript(script: ScriptEntry): Record<string, unknown> {
  return {
    id: script.id,
    name: script.name,
    ...(script.description ? { description: script.description } : {}),
    ...(script.groupId ? { groupId: script.groupId } : {}),
    updatedAt: script.updatedAt
  }
}

function findScript(deps: HostScriptToolsDeps, id: string): ScriptEntry | undefined {
  return deps.scripts.list().find((item) => item.id === id)
}

function findGroup(deps: HostScriptToolsDeps, id: string): ScriptGroup | undefined {
  return deps.scripts.listGroups().find((item) => item.id === id)
}

function validateGroup(deps: HostScriptToolsDeps, groupId: string | null | undefined): string | undefined {
  if (groupId && !findGroup(deps, groupId)) {
    return `Script group not found: ${groupId}. Use list_host_script_groups to see available groups.`
  }
}

/** 审批卡显示有限长度的正文预览，确保用户能看出将保存的命令，同时不塞入整份大脚本。 */
function approvalPreview(content: string): string {
  const safe = content.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '�')
  return safe.length > 500 ? `${safe.slice(0, 500)}\n… (preview truncated)` : safe
}

export function buildHostScriptTools(deps: HostScriptToolsDeps): ToolSet {
  return {
    list_host_scripts: tool({
      description: 'List host-script ids, names, descriptions, groups and update times. Bodies are omitted; use get_host_script to inspect one script. These are command snippets the user runs from the Hosts area after choosing a host, not project files.',
      inputSchema: z.object({}),
      execute: async () => JSON.stringify(deps.scripts.list().map(summarizeHostScript), null, 2)
    }),

    get_host_script: tool({
      description: 'Read the full body of one host script by id. Get the id with list_host_scripts first. This only reads or prepares an edit; it does not execute commands.',
      inputSchema: z.object({ id: z.string().trim().min(1).describe('Host script id') }),
      execute: async ({ id }) => {
        const script = findScript(deps, id)
        return script ? JSON.stringify(script, null, 2) : `Host script not found: ${id}. Use list_host_scripts to get current ids.`
      }
    }),

    create_host_script: tool({
      description: 'Create a saved script in the global host-script library. Provide a name and command body; description and group id are optional. This only saves commands and never connects to a host or runs them. The current permission mode applies.',
      inputSchema: z.object({
        name: z.string().trim().min(1).describe('Script name'),
        content: z.string().min(1).describe('Raw command text to save; it will not be executed'),
        description: z.string().optional().describe('Optional description'),
        groupId: z.string().trim().min(1).optional().describe('Optional group id; get it from list_host_script_groups')
      }),
      execute: async ({ name, content, description, groupId }, options) => {
        const invalidGroup = validateGroup(deps, groupId)
        if (invalidGroup) return invalidGroup
        const beforeIds = new Set(deps.scripts.list().map((item) => item.id))
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The host script was not created',
          command: `Create host script "${name}" (${content.length} characters${groupId ? `, group ${groupId}` : ''}):\n${approvalPreview(content)}`,
          toolCallId: options.toolCallId,
          toolName: 'create_host_script'
        })
        if (refused) return refused
        const saved = deps.scripts.save({
          name, content,
          ...(description !== undefined ? { description } : {}),
          ...(groupId ? { groupId } : {})
        })
        const created = saved.find((item) => !beforeIds.has(item.id))
        return JSON.stringify({
          ok: true,
          ...(created ? { script: summarizeHostScript(created) } : {}),
          note: 'Saved to the host-script library. The user must select a host in the Hosts area and run it manually.'
        }, null, 2)
      }
    }),

    update_host_script: tool({
      description: 'Update a saved host script. Confirm the id with list_host_scripts; pass only fields to change. Empty description or null clears it; groupId=null moves it to ungrouped. The command body is stored as data and never executed.',
      inputSchema: z.object({
        id: z.string().trim().min(1).describe('Host script id'),
        name: z.string().trim().min(1).optional().describe('New name'),
        content: z.string().optional().describe('New raw command body; it will not be executed'),
        description: z.string().nullable().optional().describe('New description; empty string or null clears it'),
        groupId: z.string().trim().min(1).nullable().optional().describe('New group id; null moves it to ungrouped')
      }),
      execute: async ({ id, name, content, description, groupId }, options) => {
        const current = findScript(deps, id)
        if (!current) return `Host script not found: ${id}. Use list_host_scripts to get current ids.`
        if (name === undefined && content === undefined && description === undefined && groupId === undefined) {
          return 'No fields to update. Provide at least one of name, content, description, or groupId.'
        }
        const invalidGroup = validateGroup(deps, groupId)
        if (invalidGroup) return invalidGroup

        const changes: string[] = []
        if (name !== undefined && name !== current.name) changes.push(`Rename to "${name}"`)
        if (content !== undefined && content !== current.content) {
          changes.push(`Replace command body (${content.length} characters):\n${approvalPreview(content)}`)
        }
        const nextDescription = description === null ? '' : description
        if (nextDescription !== undefined && nextDescription !== (current.description ?? '')) {
          changes.push(nextDescription ? 'Update description' : 'Clear description')
        }
        const nextGroupId = groupId === null ? undefined : groupId
        if (groupId !== undefined && nextGroupId !== current.groupId) {
          changes.push(nextGroupId ? `Move to group ${nextGroupId}` : 'Move to ungrouped')
        }
        if (!changes.length) return 'The specified fields match their current values; there are no changes to save.'

        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The host script was not updated',
          command: `Update host script "${current.name}": ${changes.join('; ')}`,
          toolCallId: options.toolCallId,
          toolName: 'update_host_script'
        })
        if (refused) return refused
        const patch: ScriptInput = { id }
        if (name !== undefined) patch.name = name
        if (content !== undefined) patch.content = content
        if (description !== undefined) patch.description = nextDescription ?? ''
        if (groupId !== undefined) patch.groupId = nextGroupId
        const saved = deps.scripts.save(patch)
        const updated = saved.find((item) => item.id === id) ?? { ...current, ...patch, updatedAt: Date.now() }
        return JSON.stringify({ ok: true, script: summarizeHostScript(updated) }, null, 2)
      }
    }),

    delete_host_script: tool({
      description: 'Delete a host script. First use list_host_scripts to verify its id and name. This permanently removes the record from the global library and does not run it.',
      inputSchema: z.object({ id: z.string().trim().min(1).describe('Host script id') }),
      execute: async ({ id }, options) => {
        const current = findScript(deps, id)
        if (!current) return `Host script not found: ${id}. Use list_host_scripts to get current ids.`
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The host script was not deleted',
          command: `Delete host script "${current.name}"`,
          toolCallId: options.toolCallId,
          toolName: 'delete_host_script'
        })
        if (refused) return refused
        deps.scripts.remove(id)
        return JSON.stringify({ ok: true, deleted: { id, name: current.name } })
      }
    }),

    list_host_script_groups: tool({
      description: 'List host-script group ids, names and script counts. Groups are flat; ungrouped scripts have no groupId.',
      inputSchema: z.object({}),
      execute: async () => {
        const scripts = deps.scripts.list()
        const groups = deps.scripts.listGroups().map((group) => ({
          ...group, scriptCount: scripts.filter((item) => item.groupId === group.id).length
        }))
        return JSON.stringify({ groups, ungroupedScriptCount: scripts.filter((item) => !item.groupId).length }, null, 2)
      }
    }),

    save_host_script_group: tool({
      description: 'Create or rename a host-script group (flat categorization). Omit id to create; pass id to rename. Existing scripts keep their group assignment.',
      inputSchema: z.object({
        id: z.string().trim().min(1).optional().describe('Existing group id; omit to create'),
        name: z.string().trim().min(1).describe('Group name')
      }),
      execute: async ({ id, name }, options) => {
        const current = id ? findGroup(deps, id) : undefined
        if (id && !current) return `Script group not found: ${id}. Use list_host_script_groups to get current ids.`
        if (current?.name === name) return 'The group name is unchanged; nothing to save.'
        const beforeIds = new Set(deps.scripts.listGroups().map((item) => item.id))
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: current ? 'The script group was not updated' : 'The script group was not created',
          command: current ? `Rename host-script group "${current.name}" to "${name}"` : `Create host-script group "${name}"`,
          toolCallId: options.toolCallId,
          toolName: 'save_host_script_group'
        })
        if (refused) return refused
        const groups = deps.scripts.saveGroup({ ...(id ? { id } : {}), name })
        const saved = id ? groups.find((item) => item.id === id) : groups.find((item) => !beforeIds.has(item.id))
        return JSON.stringify({ ok: true, ...(saved ? { group: saved } : {}) }, null, 2)
      }
    }),

    delete_host_script_group: tool({
      description: 'Delete a host-script group. Confirm its id with list_host_script_groups. By default only the group is deleted and its scripts are retained as ungrouped; scripts are permanently deleted only when deleteScripts=true.',
      inputSchema: z.object({
        id: z.string().trim().min(1).describe('Group id'),
        deleteScripts: z.boolean().optional().describe('Set true to also delete scripts in the group; defaults to false')
      }),
      execute: async ({ id, deleteScripts = false }, options) => {
        const group = findGroup(deps, id)
        if (!group) return `Script group not found: ${id}. Use list_host_script_groups to get current ids.`
        const scriptCount = deps.scripts.list().filter((item) => item.groupId === id).length
        const impact = deleteScripts
          ? `and permanently delete ${scriptCount} script(s)`
          : `keep ${scriptCount} script(s) and move them to ungrouped`
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The script group was not deleted',
          command: `Delete host-script group "${group.name}"; ${impact}`,
          toolCallId: options.toolCallId,
          toolName: 'delete_host_script_group'
        })
        if (refused) return refused
        const result = deps.scripts.removeGroup(id, deleteScripts)
        return JSON.stringify({
          ok: true,
          deletedGroup: { id, name: group.name },
          ...(deleteScripts ? { deletedScriptCount: scriptCount } : { ungroupedScriptCount: scriptCount }),
          remainingGroups: result.groups.length
        }, null, 2)
      }
    })
  }
}
