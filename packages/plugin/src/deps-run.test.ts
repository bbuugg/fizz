/** 防回归：逐插件安装、旧根迁移、取消与失败回滚。只模拟 npm 进程，文件写入临时目录。 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { promises as fs, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cancelRootDependencySync, rootDependencySyncStatus, syncRootDependencies } from './deps'

const npm = vi.hoisted(() => ({ install: vi.fn(), kill: vi.fn(), probe: vi.fn() }))
vi.mock('node:child_process', () => ({
  spawn: (_cmd: string, args: string[], { cwd }: { cwd: string }) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(),
      kill: () => { npm.kill(); queueMicrotask(() => child.emit('close', -1)) }
    })
    queueMicrotask(() => {
      const command = args.at(-1)!
      if (command.includes('--version')) {
        npm.probe()
        child.stdout.write('10.9.0\n')
        child.emit('close', 0)
        return
      }
      writeFileSync(join(cwd, 'package-lock.json'), '{}')
      const code = npm.install(cwd, command)
      if (code === 'hang') return
      if (code) child.stderr.write('npm error E404\n')
      child.emit('close', code ?? 0)
    })
    return child
  }
}))

let rootDir: string
const owner = (id: string) => ({ id, dir: join(rootDir, id), dependencies: { foo: '^1' } })
const original = '{"name":"author","dependencies":{}}'
beforeEach(async () => {
  vi.resetAllMocks()
  rootDir = await fs.mkdtemp(join(tmpdir(), 'fizz-deps-'))
  for (const id of ['a', 'b']) {
    await fs.mkdir(owner(id).dir)
    await fs.writeFile(join(owner(id).dir, 'package.json'), original)
  }
})
afterEach(async () => { await fs.rm(rootDir, { force: true, recursive: true }) })

it('探测 npm 期间取消不会继续安装', async () => {
  const controller = new AbortController()
  npm.probe.mockImplementationOnce(() => controller.abort())
  const result = await syncRootDependencies({ rootDir, owners: [owner('a')], signal: controller.signal })
  expect(result.cancelled).toBe(true)
  expect(npm.install).not.toHaveBeenCalled()
})

it('仅全量成功后才删除共享依赖；无依赖的单插件安装也不能清根', async () => {
  await fs.writeFile(join(rootDir, 'package.json'), '{"name":"fizz-plugin-root"}')
  await fs.mkdir(join(rootDir, 'node_modules'))
  await fs.writeFile(join(rootDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9')
  await fs.writeFile(join(rootDir, '.npmrc'), 'audit=false')
  for (const owners of [[], [owner('a')]]) {
    await syncRootDependencies({ rootDir, owners, partial: true })
    expect(existsSync(join(rootDir, 'node_modules'))).toBe(true)
    expect(existsSync(join(rootDir, 'pnpm-lock.yaml'))).toBe(true)
  }
  npm.install.mockClear()
  const result = await syncRootDependencies({ rootDir, owners: [owner('b'), owner('a')] })
  expect(result.ok).toBe(true)
  expect(npm.install.mock.calls.map(([dir]) => dir)).toEqual([owner('a').dir, owner('b').dir])
  for (const [, command] of npm.install.mock.calls) expect(command).toContain('install --legacy-peer-deps --omit=dev --workspaces=false')
  for (const name of ['node_modules', 'package.json', 'pnpm-lock.yaml']) expect(existsSync(join(rootDir, name))).toBe(false)
  expect(await fs.readFile(join(rootDir, '.npmrc'), 'utf8')).toBe('audit=false')
  const path = join(owner('a').dir, 'package.json')
  expect(JSON.parse(await fs.readFile(path, 'utf8'))).toMatchObject({ name: 'author', dependencies: { foo: '^1' } })
  const custom = '{"name":"author","dependencies":{"foo":"^1"}}\n'
  await fs.writeFile(path, custom)
  await syncRootDependencies({ rootDir, owners: [owner('a')] })
  expect(await fs.readFile(path, 'utf8')).toBe(custom)
})

it('失败只回滚当前插件，不影响先前安装', async () => {
  npm.install.mockReturnValueOnce(0).mockReturnValueOnce(1)
  const result = await syncRootDependencies({ rootDir, owners: [owner('a'), owner('b')] })
  expect(result.ok).toBe(false)
  expect(result.output).toContain('E404')
  expect(await fs.readFile(join(owner('b').dir, 'package.json'), 'utf8')).toBe(original)
  expect(existsSync(join(owner('b').dir, 'package-lock.json'))).toBe(false)
  expect(existsSync(join(owner('a').dir, 'package-lock.json'))).toBe(true)
})

it('运行中取消杀进程并回滚，排队时取消不再启动', async () => {
  npm.install.mockReturnValueOnce('hang')
  const first = syncRootDependencies({ rootDir, owners: [owner('a')] })
  await vi.waitFor(() => expect(npm.install).toHaveBeenCalledOnce())
  const controller = new AbortController()
  const second = syncRootDependencies({ rootDir, owners: [owner('b')], signal: controller.signal })
  controller.abort()
  expect(cancelRootDependencySync(rootDir)).toBe(true)
  expect((await first).cancelled).toBe(true)
  expect((await second).cancelled).toBe(true)
  expect(npm.install).toHaveBeenCalledOnce()
  expect(npm.kill).toHaveBeenCalledOnce()
  expect(rootDependencySyncStatus(rootDir).running).toBe(false)
  expect(await fs.readFile(join(owner('a').dir, 'package.json'), 'utf8')).toBe(original)
})

it('空根无变化', async () => {
  expect((await syncRootDependencies({ rootDir, owners: [] })).changed).toBe(false)
  expect(npm.install).not.toHaveBeenCalled()
})
