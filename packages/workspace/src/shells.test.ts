/**
 * 这条测试在防什么回归：
 *
 * `resolveAgentShell` 是「设置里选的 shell → 实际可执行文件」的唯一判定（工具层
 * shellNote 与执行层 resolveShellSpawn 共用）。它必须满足四件事：
 * 1. 默认 auto 保持改造前的行为（Windows 优先 Git Bash，没有才 PowerShell；POSIX 用 bash）；
 * 2. 选中值是**检测到的 shell id**（pwsh / powershell / cmd / gitbash / wsl / nu / zsh / fish…），
 *    按该 profile 的可执行文件跑，而不是只认几个写死的枚举；
 * 3. 选中的 shell 已不可用时回落 auto，不让命令起不来；
 * 4. **Windows 沙箱下无条件强制 PowerShell**（包括显式选了 cmd / gitbash / wsl）。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveAgentShell } from './shells'

const ENV_KEYS = [
  'ProgramFiles',
  'ProgramFiles(x86)',
  'LOCALAPPDATA',
  'SystemRoot',
  'PATH',
  'PATHEXT',
  'COMSPEC',
  'SHELL'
] as const

function touch(file: string): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, '')
}

const baseName = (command: string): string => command.split(/[\\/]/).pop() ?? ''

describe('resolveAgentShell', () => {
  const originalPlatform = process.platform
  const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]])) as Record<
    (typeof ENV_KEYS)[number],
    string | undefined
  >
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'fizz-shells-'))
    // 把探测会看的环境变量全部指到临时目录，避免命中本机真实安装的 shell
    process.env.ProgramFiles = join(root, 'pf')
    process.env['ProgramFiles(x86)'] = join(root, 'pf86')
    process.env.LOCALAPPDATA = join(root, 'local')
    process.env.SystemRoot = join(root, 'win')
    process.env.PATH = join(root, 'path')
    process.env.PATHEXT = '.EXE;.CMD'
    delete process.env.COMSPEC
    delete process.env.SHELL
    touch(join(root, 'pf', 'PowerShell', '7', 'pwsh.exe'))
    touch(join(root, 'pf', 'Git', 'bin', 'bash.exe'))
    touch(join(root, 'win', 'System32', 'cmd.exe'))
    touch(join(root, 'win', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'))
    touch(join(root, 'win', 'System32', 'wsl.exe'))
    touch(join(root, 'path', 'nu.exe'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    for (const key of ENV_KEYS) {
      const value = originalEnv[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const onPlatform = (platform: NodeJS.Platform): void => {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  }

  const pwshPath = (): string => join(root, 'pf', 'PowerShell', '7', 'pwsh.exe')
  const powershellPath = (): string =>
    join(root, 'win', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

  it('Windows auto：有 Git Bash 用 Git Bash', () => {
    onPlatform('win32')
    expect(resolveAgentShell('auto')).toEqual({
      kind: 'gitbash',
      command: join(root, 'pf', 'Git', 'bin', 'bash.exe')
    })
  })

  it('Windows 按检测到的 profile 区分 PowerShell 7 与 5.1', () => {
    onPlatform('win32')
    expect(resolveAgentShell('pwsh')).toEqual({ kind: 'powershell', command: pwshPath() })
    expect(resolveAgentShell('powershell')).toEqual({
      kind: 'powershell',
      command: powershellPath()
    })
  })

  it('Windows 显式 cmd：走探测到的 cmd（优先 COMSPEC）', () => {
    onPlatform('win32')
    expect(resolveAgentShell('cmd')).toEqual({
      kind: 'cmd',
      command: join(root, 'win', 'System32', 'cmd.exe')
    })
    process.env.COMSPEC = join(root, 'win', 'System32', 'cmd.exe')
    expect(resolveAgentShell('cmd')).toEqual({
      kind: 'cmd',
      command: join(root, 'win', 'System32', 'cmd.exe')
    })
  })

  it('Windows 检测到的 wsl / nu 也能被选中', () => {
    onPlatform('win32')
    expect(resolveAgentShell('wsl')).toEqual({
      kind: 'wsl',
      command: join(root, 'win', 'System32', 'wsl.exe')
    })
    expect(resolveAgentShell('nu')).toEqual({
      kind: 'nu',
      command: join(root, 'path', 'nu.exe')
    })
  })

  it('Windows 没装 Git Bash：auto 回落 PowerShell；选中的 shell 不存在也回落 auto', () => {
    onPlatform('win32')
    rmSync(join(root, 'pf', 'Git'), { recursive: true, force: true })
    expect(resolveAgentShell('auto')).toEqual({ kind: 'powershell', command: pwshPath() })
    expect(resolveAgentShell('gitbash')).toEqual({ kind: 'powershell', command: pwshPath() })
    touch(join(root, 'pf', 'Git', 'bin', 'bash.exe'))
    // 不存在的 id（比如已经卸载的 shell）→ 回落 auto（此时有 Git Bash）
    expect(resolveAgentShell('removed-shell').kind).toBe('gitbash')
  })

  it('Windows 沙箱：无条件强制 PowerShell（连 cmd / gitbash / wsl 也不可用）', () => {
    onPlatform('win32')
    for (const value of ['auto', 'gitbash', 'cmd', 'pwsh', 'powershell', 'wsl', 'nu']) {
      expect(resolveAgentShell(value, { sandboxed: true })).toEqual({
        kind: 'powershell',
        command: pwshPath()
      })
    }
  })

  it('没有 pwsh 7 时强制 / 回落的 PowerShell 用系统自带的 5.1', () => {
    onPlatform('win32')
    rmSync(join(root, 'pf', 'PowerShell'), { recursive: true, force: true })
    expect(resolveAgentShell('auto', { sandboxed: true })).toEqual({
      kind: 'powershell',
      command: powershellPath()
    })
  })

  it('POSIX：跟随检测到的 profile（默认 bash，可选 sh / zsh / fish）', () => {
    onPlatform('linux')
    touch(join(root, 'path', 'bash'))
    touch(join(root, 'path', 'sh'))
    touch(join(root, 'path', 'zsh'))
    touch(join(root, 'path', 'fish'))
    const auto = resolveAgentShell('auto')
    expect(auto.kind).toBe('posix')
    expect(baseName(auto.command)).toBe('bash')
    const sh = resolveAgentShell('sh')
    expect(sh.kind).toBe('posix')
    expect(baseName(sh.command)).toBe('sh')
    const zsh = resolveAgentShell('zsh')
    expect(zsh.kind).toBe('posix')
    expect(baseName(zsh.command)).toBe('zsh')
    expect(resolveAgentShell('fish').kind).toBe('fish')
    // Windows 专用 id 在 POSIX 上按 auto 回落，不报错
    expect(resolveAgentShell('cmd').kind).toBe('posix')
  })
})
