/**
 * 助手的「能力与约束」提示词基线。
 *
 * 防的回归：**工具挂了但提示词没说**（模型不知道自己能干什么），或反过来
 * 提示词教模型用 `read` / `todo` / `create_conversation` 这种装配层根本没给的能力 ——
 * 后者比缺能力更糟，模型会反复试一条永远被拒的路。
 *
 * 2026-11 起重挂 `run_command`（仍不挂文件读写工具）：能力变化必须同时反映到提示词里。
 */
import { describe, expect, it } from 'vitest'
import { buildAssistantInstructions } from './assistant-turn'

describe('buildAssistantInstructions', () => {
  it('把当前能用的能力写清楚（项目 / 定时任务 / web_fetch / run_command）', () => {
    const s = buildAssistantInstructions()
    expect(s).toContain('list_projects')
    expect(s).toContain('create_task_trigger')
    expect(s).toContain('web_fetch')
    expect(s).toContain('run_command')
  })

  it('说明有 run_command、但没有文件读写工具', () => {
    const s = buildAssistantInstructions()
    expect(s).toContain('没有文件读写工具，但有 run_command')
    expect(s).toContain('workdir')
    expect(s).toContain('不校验工作区越界')
    expect(s).toContain('遵循当前权限档')
  })

  it('不再引导调用已移除工具，定时任务启停统一用 update', () => {
    const s = buildAssistantInstructions()
    for (const name of ['list_dirs', 'open_project', 'create_plugin', 'set_task_trigger_enabled']) {
      expect(s).not.toContain(name)
    }
    expect(s).toContain('id + enabled=true / false')
  })

  it('不再教模型去用未挂载的 read / todo / create_conversation', () => {
    const s = buildAssistantInstructions()
    expect(s).not.toContain('用 read 加 offset / limit 续读')
    expect(s).not.toContain('todo 只在确实有三步以上时建清单')
    expect(s).not.toContain('create_conversation')
  })

  it('全局配置工具仍在能力清单里（模型配置 / MCP / ACP）', () => {
    const s = buildAssistantInstructions()
    expect(s).toContain('list_model_configs')
    expect(s).toContain('list_mcp_servers')
    expect(s).toContain('create_acp_agent')
    expect(s).toContain('probe_acp_models')
  })

  it('说明子智能体配置 CRUD、默认关闭、内置不可删除和生效范围', () => {
    const s = buildAssistantInstructions()
    for (const name of ['list_subagents', 'get_subagent', 'create_subagent', 'update_subagent', 'delete_subagent']) {
      expect(s).toContain(name)
    }
    expect(s).toContain('子智能体默认不启用')
    expect(s).toContain('不能删除')
    expect(s).toContain('不会让当前助手获得派活工具')
    expect(s).toContain('不会中止已经运行的子智能体')
  })
})
