/** 防回归：桌面图标去掉源图为 APK 加的透明留白，但不修改共用源图或移动端产物；只记录命令，不启动真实进程、不写文件。 */
import { execFileSync } from 'node:child_process'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))
vi.mock('node:fs', () => ({ mkdirSync: vi.fn(), rmSync: vi.fn() }))

let commands: { command: string; args: readonly string[] }[] = []
beforeAll(async () => {
  const script = './generate-icons.mjs'
  await import(script)
  commands = vi.mocked(execFileSync).mock.calls.map(([command, args]) => ({
    command,
    args: args as readonly string[]
  }))
})

describe('desktop icon padding', () => {
  it.each([16, 32, 48, 64, 128, 256, 512])('normalizes transparent padding for the %dpx icon', (size) => {
    const args = commands
      .map((call) => call.args)
      .find((args) => args.at(-1)?.replaceAll('\\', '/').endsWith(`/icons/${size}x${size}.png`))!

    expect(args).toBeDefined()
    // 必须先清透明边，再缩主体；否则源图里的额外内边距仍会被保留。
    expect(args.slice(1, 3)).toEqual(['-trim', '+repage'])
    const artwork = Math.round(size * 0.95)
    expect(args[args.indexOf('-resize') + 1]).toBe(`${artwork}x${artwork}`)
    expect(args[args.indexOf('-extent') + 1]).toBe(`${size}x${size}`)
    expect(args[args.indexOf('-gravity') + 1]).toBe('center')
  })

  it('only writes desktop outputs, leaving shared and APK sources alone', () => {
    expect(commands).toHaveLength(11)
    for (const { command, args } of commands) {
      expect(command).toBe('magick')
      expect(args.at(-1)?.replaceAll('\\', '/')).toMatch(/\/(?:build\/(?:icons\/\d+x\d+\.png|icon\.ico)|apps\/desktop\/resources\/(?:app-icon\.png|tray-icon\.(?:png|ico)))$/)
    }
  })
})
