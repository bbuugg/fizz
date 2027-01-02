/**
 * 这条测试在防什么回归：
 *
 * `resolveShellSpawn` 把选中的 shell 翻译成各家的参数形状 —— PowerShell 是
 * `-NoLogo -NoProfile -NonInteractive -Command` 加 UTF-8 前置、Git Bash / bash 是
 * `-lc`、cmd 是 `/d /s /c`。参数形状写错时会静默失败（命令不执行 / 引号被吃），
 * 所以这里钉住三类 shell 的 argv 与选项透传，不 spawn 真实进程。
 */
import { dirname, join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResolvedAgentShell } from '@fizz/workspace/shells'

vi.mock('@fizz/workspace/shells', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fizz/workspace/shells')>()
  return { ...actual, resolveAgentShell: vi.fn() }
})

import { resolveAgentShell } from '@fizz/workspace/shells'
import { resolveShellSpawn } from './backend'

const resolveMock = vi.mocked(resolveAgentShell)

function agentShell(kind: ResolvedAgentShell['kind'], command: string): ResolvedAgentShell {
  return { kind, command }
}

describe('resolveShellSpawn · 按所选 shell 生成 argv', () => {
  beforeEach(() => {
    resolveMock.mockReset()
  })

  it('默认走 auto，并把沙箱标记原样交给 resolveAgentShell', () => {
    resolveMock.mockReturnValue(agentShell('posix', '/bin/bash'))
    resolveShellSpawn('echo hi')
    expect(resolveMock).toHaveBeenCalledWith('auto', { sandboxed: false })
    resolveShellSpawn('echo hi', { sandboxed: true })
    expect(resolveMock).toHaveBeenCalledWith('auto', { sandboxed: true })
  })

  it('显式 shell 原样透传', () => {
    resolveMock.mockReturnValue(agentShell('cmd', 'cmd.exe'))
    resolveShellSpawn('echo hi', { shell: 'cmd' })
    expect(resolveMock).toHaveBeenCalledWith('cmd', { sandboxed: false })
  })

  it('PowerShell：-Command 且带 UTF-8 编码前置', () => {
    resolveMock.mockReturnValue(agentShell('powershell', 'C:/pwsh.exe'))
    const out = resolveShellSpawn('Get-ChildItem')
    expect(out.shellCmd).toBe('C:/pwsh.exe')
    expect(out.shellArgs.slice(0, 4)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command'
    ])
    expect(out.shellArgs[4]).toContain('[Console]::OutputEncoding=[Text.Encoding]::UTF8;')
    expect(out.shellArgs[4]?.endsWith('Get-ChildItem')).toBe(true)
    expect(out.env.PATH).toBe(process.env.PATH)
  })

  it('cmd：/d /s /c', () => {
    resolveMock.mockReturnValue(agentShell('cmd', 'cmd.exe'))
    const out = resolveShellSpawn('dir')
    expect(out.shellCmd).toBe('cmd.exe')
    expect(out.shellArgs).toEqual(['/d', '/s', '/c', 'dir'])
  })

  it('Git Bash：-lc，并把 usr/bin 拼到 PATH 前面', () => {
    resolveMock.mockReturnValue(agentShell('gitbash', 'C:/Program Files/Git/bin/bash.exe'))
    const out = resolveShellSpawn('ls')
    expect(out.shellCmd).toBe('C:/Program Files/Git/bin/bash.exe')
    expect(out.shellArgs).toEqual(['-lc', 'ls'])
    expect(out.env.PATH).toBe(
      `${join(dirname('C:/Program Files/Git/bin/bash.exe'), '..', 'usr', 'bin')};${process.env.PATH ?? ''}`
    )
  })

  it('POSIX shell：-lc；fish 用 -l -c，csh 用 -c', () => {
    resolveMock.mockReturnValue(agentShell('posix', '/bin/bash'))
    expect(resolveShellSpawn('ls').shellArgs).toEqual(['-lc', 'ls'])
    expect(resolveShellSpawn('ls').env.PATH).toBe(process.env.PATH)
    resolveMock.mockReturnValue(agentShell('fish', '/usr/bin/fish'))
    expect(resolveShellSpawn('ls').shellArgs).toEqual(['-l', '-c', 'ls'])
    resolveMock.mockReturnValue(agentShell('csh', '/bin/csh'))
    expect(resolveShellSpawn('ls').shellArgs).toEqual(['-c', 'ls'])
  })

  it('wsl / nu 的参数形状', () => {
    resolveMock.mockReturnValue(agentShell('wsl', 'C:/Windows/System32/wsl.exe'))
    expect(resolveShellSpawn('ls').shellArgs).toEqual(['-e', 'bash', '-lc', 'ls'])
    resolveMock.mockReturnValue(agentShell('nu', 'C:/nu.exe'))
    expect(resolveShellSpawn('ls').shellArgs).toEqual(['-c', 'ls'])
  })
})
