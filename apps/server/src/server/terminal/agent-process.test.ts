/** 钉住进程表解析与「从 shell 进程树里选前台 agent」的选择规则。 */
import { describe, expect, it } from 'vitest'
import { findAgentInProcessTree, parseProcessTable } from './agent-process'

const ps = (lines: string[]): string => lines.join('\n')

describe('terminal agent process detection', () => {
  it('解析 ps 输出，忽略坏行', () => {
    const rows = parseProcessTable(
      ps([
        '  100   1 Ss   /bin/bash --login -i',
        '  101 100 Sl   claude --continue',
        'broken line',
        ''
      ])
    )
    expect(rows).toEqual([
      { pid: 100, ppid: 1, stat: 'Ss', command: '/bin/bash --login -i' },
      { pid: 101, ppid: 100, stat: 'Sl', command: 'claude --continue' }
    ])
  })

  it('从 shell 后代里认出 agent（含 node 包装）', () => {
    const rows = parseProcessTable(
      ps([
        '  100   1 Ss   /bin/zsh -l',
        '  101 100 Sl   node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js',
        '  102 101 S    node helper.js'
      ])
    )
    expect(findAgentInProcessTree(rows, 100)).toMatchObject({ agentId: 'claude', pid: 101 })
  })

  it('直接以 agent 为 PTY 主进程时认 shell 自身', () => {
    const rows = parseProcessTable(ps(['  200   1 Sl   /usr/local/bin/codex']))
    expect(findAgentInProcessTree(rows, 200)).toMatchObject({ agentId: 'codex', pid: 200 })
  })

  it('同层并列两个不同 agent 不猜身份', () => {
    const rows = parseProcessTable(
      ps([
        '  300   1 Ss   /bin/bash',
        '  301 300 Sl   claude',
        '  302 300 Sl   codex'
      ])
    )
    expect(findAgentInProcessTree(rows, 300)).toBeNull()
  })

  it('普通命令 / 僵尸进程不算 agent', () => {
    const rows = parseProcessTable(
      ps([
        '  400   1 Ss   /bin/bash',
        '  401 400 Sl   vim README.md',
        '  402 400 Z    claude',
        '  403 400 Sl   npm i opencode-ai'
      ])
    )
    expect(findAgentInProcessTree(rows, 400)).toBeNull()
    expect(findAgentInProcessTree(rows, 999)).toBeNull()
  })
})
