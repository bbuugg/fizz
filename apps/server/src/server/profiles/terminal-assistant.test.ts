/**
 * 终端助手提示词的回归护栏。
 *
 * 防的回归：工具挂了但提示词没说（模型不知道自己能操作终端），或提示词里
 * 出现项目管理能力（装配层根本没挂，模型会反复试一条永远被拒的路）。
 */
import { describe, expect, it } from 'vitest'
import { buildTerminalAssistantAssembly, buildTerminalAssistantInstructions } from './terminal-assistant'

const specs = [
  { name: 'run_in_terminal', description: '执行一条命令' },
  { name: 'read_terminal_output', description: '读取终端输出' }
]

describe('buildTerminalAssistantInstructions', () => {
  it('说明操作对象是当前可见终端，并列出实际挂上的工具', () => {
    const text = buildTerminalAssistantInstructions('发起本轮对话的终端', specs)
    expect(text).toContain('当前终端：发起本轮对话的终端')
    expect(text).toContain('run_in_terminal：执行一条命令')
    expect(text).toContain('read_terminal_output：读取终端输出')
  })

  it('没有项目 / 全局配置能力，也不教模型切终端', () => {
    const text = buildTerminalAssistantInstructions('终端', specs)
    expect(text).not.toContain('create_project')
    expect(text).not.toContain('list_mcp_servers')
    expect(text).not.toContain('sessionId')
    expect(text).toContain('不要尝试指定或切换到另一条终端')
  })

  it('交互式程序与长任务的处置写进了提示词', () => {
    const text = buildTerminalAssistantInstructions('终端', specs)
    expect(text).toContain('先用发送按键退出')
    expect(text).toContain('不要连续快速调用')
    expect(text).toContain('"q"')
  })
})

describe('buildTerminalAssistantAssembly', () => {
  it('只挂客户端工具，没有文件 / 项目管理工具', () => {
    const assembly = buildTerminalAssistantAssembly({
      hostLabel: '终端',
      specs,
      tools: { run_in_terminal: {} }
    })
    expect(assembly.plugins).toHaveLength(1)
    expect(assembly.instructions).toContain('run_in_terminal')
  })
})
