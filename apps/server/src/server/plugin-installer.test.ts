/**
 * 防回归：后台任务安装插件必须按 1→4 打出步骤标记；失败或取消时临时目录 / 已写入目录全部撤回，
 * 不能留下每次扫盘都报错的半个插件目录；在线批量更新克隆后必须核对确认 ID。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const state = vi.hoisted(() => ({ rootDir: '' }))

vi.mock('@fizz/plugin/loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fizz/plugin/loader')>()),
  invalidatePluginModule: vi.fn()
}))
vi.mock('./plugin-roots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./plugin-roots')>()),
  serverPluginRoots: () => [{ dir: state.rootDir, source: 'user', label: 'test' }],
  withRuntimeConfig: (list: unknown) => list,
  discoverServerPlugins: async () => {
    const { readdir } = await import('node:fs/promises')
    const { readPluginManifest } = await import('@fizz/plugin/loader')
    const entries = await readdir(state.rootDir, { withFileTypes: true })
    const list: Array<{ id: string; dir: string; root: string; manifest: { dependencies?: Record<string, string> } }> = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      try {
        const { manifest } = await readPluginManifest(join(state.rootDir, entry.name))
        list.push({ id: manifest.id, dir: join(state.rootDir, entry.name), root: state.rootDir, manifest })
      } catch {
        // 非插件目录忽略
      }
    }
    return list
  }
}))
vi.mock('@fizz/workspace/git', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fizz/workspace/git')>()),
  cloneRepo: vi.fn(), gitOrThrow: vi.fn()
}))
vi.mock('./plugin-deps', () => ({
  syncPluginRootDeps: vi.fn(async () => ({ ok: true, output: '', warnings: [], changed: false }))
}))
vi.mock('./plugin-models', () => ({ invalidatePluginModels: vi.fn(), refreshPluginModels: vi.fn(async () => {}) }))
vi.mock('./plugin-runtime', () => ({ invalidatePluginRuntime: vi.fn(async () => {}) }))
vi.mock('./conversation-hooks', () => ({ invalidateConversationHooks: vi.fn(async () => {}) }))
vi.mock('./speech/providers', () => ({ invalidateSpeechProviders: vi.fn() }))
vi.mock('./tts/providers', () => ({ invalidateTtsProviders: vi.fn() }))

import { cloneRepo, gitOrThrow } from '@fizz/workspace/git'
import { invalidatePluginRuntime } from './plugin-runtime'
import { syncPluginRootDeps } from './plugin-deps'
import { beginPluginEdit, editingPlugin } from './plugin-lifecycle'
import { runPluginInstall } from './plugin-installer'
import { discardGitPluginPreview, leaseGitPluginPreview, previewGitPlugin } from './plugin-git-preview'

const previewIds: string[] = []
async function prepareGit(id: string, version = '1.0.0') {
  vi.mocked(cloneRepo).mockImplementationOnce(async ({ destDir }) => {
    for (const file of pluginFiles(id, version)) await writeFile(join(destDir, file.path), Buffer.from(file.content, 'base64'))
    return { code: 0, stdout: '', stderr: '' }
  })
  vi.mocked(gitOrThrow).mockResolvedValueOnce('confirmed-revision\n')
  const preview = await previewGitPlugin('https://example.com/plugin.git', new AbortController().signal, vi.fn())
  previewIds.push(preview.previewId)
  return { source: 'git' as const, url: 'https://example.com/plugin.git', revision: preview.revision, previewId: preview.previewId }
}

function pluginFiles(id: string, version = '1.0.0'): Array<{ path: string; content: string }> {
  const json = JSON.stringify({ apiVersion: 1, id, name: id, version, entry: 'index.ts' })
  return [
    { path: 'plugin.json', content: Buffer.from(json).toString('base64') },
    { path: 'index.ts', content: Buffer.from('export default {}').toString('base64') }
  ]
}

afterEach(async () => {
  for (const id of previewIds.splice(0)) await discardGitPluginPreview(id)
  if (state.rootDir) await rm(state.rootDir, { recursive: true, force: true })
  vi.clearAllMocks()
})

describe('runPluginInstall 后台任务安装', () => {
  it('缺少分包文件时在覆盖旧插件之前拒绝安装，原插件保持完整', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-split-install-'))
    const options = { signal: new AbortController().signal, log: vi.fn(), replaceId: 'demo' }
    await runPluginInstall({ source: 'upload', files: pluginFiles('demo') }, options)
    const files = pluginFiles('demo', '1.0.1')
    files[0]!.content = Buffer.from(JSON.stringify({ apiVersion: 1, id: 'demo', name: 'demo', version: '1.0.1', entry: 'index.ts', client: { entry: 'client.js' } })).toString('base64')
    const code = '/* Fizz split bundle v1 */\nwindow.__FIZZ_PLUGIN__("demo", () => ({}))'
    const file = 'client-chunks/entry-test.js'
    files.push(
      { path: 'client.js', content: Buffer.from(code).toString('base64') },
      { path: 'client.manifest.json', content: Buffer.from(JSON.stringify({
        version: 1, entry: file, entrySha256: createHash('sha256').update(code).digest('hex'),
        chunks: [{ file, bytes: 5, sha256: 'a'.repeat(64), imports: [] }]
      })).toString('base64') }
    )
    vi.mocked(invalidatePluginRuntime).mockClear()
    await expect(runPluginInstall({ source: 'upload', files }, options)).rejects.toThrow()
    expect(invalidatePluginRuntime).not.toHaveBeenCalled()
    expect(JSON.parse(await readFile(join(state.rootDir, 'demo/plugin.json'), 'utf8')).version).toBe('1.0.0')
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it.each(['upload', 'git'] as const)('%s 新版本直接更新，不先抛目录冲突，保留原 Git 检测包', async (source) => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-update-test-'))
    const options = { signal: new AbortController().signal, log: vi.fn() }
    await runPluginInstall({ source: 'upload', files: pluginFiles('demo', '1.2.0') }, options)
    const input = source === 'git'
      ? { ...await prepareGit('demo', '1.10.0'), update: true }
      : { source: 'upload' as const, files: pluginFiles('demo', '1.10.0'), update: true }
    await runPluginInstall(input, options)
    const manifest = JSON.parse(await readFile(join(state.rootDir, 'demo/plugin.json'), 'utf8'))
    expect(manifest.version).toBe('1.10.0')
    expect(options.log).toHaveBeenCalledWith('插件更新完成')
    expect(await readdir(state.rootDir)).toEqual(['demo'])
    if (source === 'git') expect(cloneRepo).toHaveBeenCalledOnce()
  })

  it('在线批量更新无需单独检测，克隆后验证新版本并清理暂存目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-online-update-'))
    const options = { signal: new AbortController().signal, log: vi.fn(), replaceId: 'demo' }
    await runPluginInstall({ source: 'upload', files: pluginFiles('demo', '1.0.0') }, options)
    vi.mocked(cloneRepo).mockImplementationOnce(async ({ destDir }) => {
      for (const file of pluginFiles('demo', '2.0.0')) await writeFile(join(destDir, file.path), Buffer.from(file.content, 'base64'))
      return { code: 0, stdout: '', stderr: '' }
    })
    await runPluginInstall({ source: 'git', url: 'https://github.com/fizz-plugins/demo.git', update: true }, options)
    expect(JSON.parse(await readFile(join(state.rootDir, 'demo/plugin.json'), 'utf8')).version).toBe('2.0.0')
    expect(cloneRepo).toHaveBeenCalledOnce()
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it('在线仓库清单 ID 变更时拒绝更新其他插件，原版本和本地代码保持不变', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-online-update-'))
    const options = { signal: new AbortController().signal, log: vi.fn() }
    await runPluginInstall({ source: 'upload', files: pluginFiles('demo', '1.0.0') }, options)
    await writeFile(join(state.rootDir, 'demo/local'), 'local-code')
    vi.mocked(cloneRepo).mockImplementationOnce(async ({ destDir }) => {
      for (const file of pluginFiles('other', '2.0.0')) await writeFile(join(destDir, file.path), Buffer.from(file.content, 'base64'))
      return { code: 0, stdout: '', stderr: '' }
    })
    await expect(runPluginInstall(
      { source: 'git', url: 'https://github.com/fizz-plugins/demo.git', update: true }, { ...options, replaceId: 'demo' }
    )).rejects.toThrow('插件 ID 与确认覆盖的目录不一致')
    expect(JSON.parse(await readFile(join(state.rootDir, 'demo/plugin.json'), 'utf8')).version).toBe('1.0.0')
    expect(await readFile(join(state.rootDir, 'demo/local'), 'utf8')).toBe('local-code')
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it.each(['1.2.0', '1.1.0', 'invalid'])('上传更新拒绝同版本、降级或非法版本 %s，不能用覆盖标记绕过', async (version) => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-update-test-'))
    const options = { signal: new AbortController().signal, log: vi.fn(), replaceId: 'demo' }
    await runPluginInstall({ source: 'upload', files: pluginFiles('demo', '1.2.0') }, options)
    const input = { source: 'upload' as const, files: pluginFiles('demo', version), update: true }
    await expect(runPluginInstall(input, options)).rejects.toThrow(version === 'invalid' ? 'version 不合法' : '没有可更新的版本')
    expect(JSON.parse(await readFile(join(state.rootDir, 'demo/plugin.json'), 'utf8')).version).toBe('1.2.0')
  })

  it('不存在的插件不能用上传更新意图安装，确认后 ID 改变也不能更新别的目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-update-test-'))
    const input = { source: 'upload' as const, files: pluginFiles('demo', '2.0.0'), update: true }
    const options = { signal: new AbortController().signal, log: vi.fn() }
    await expect(runPluginInstall(input, options)).rejects.toThrow('插件未安装')
    await expect(runPluginInstall(input, { ...options, replaceId: 'other' })).rejects.toThrow('ID')
    expect(await readdir(state.rootDir)).toEqual([])
  })

  it.each(['upload', 'git'] as const)('%s 更新失败和取消均恢复旧版本及本地代码，不留新目录', async (source) => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-update-test-'))
    const options = { signal: new AbortController().signal, log: vi.fn() }
    await runPluginInstall({ source: 'upload', files: pluginFiles('demo', '1.0.0') }, options)
    await writeFile(join(state.rootDir, 'demo/local'), 'local-code')
    const input = source === 'git'
      ? { ...await prepareGit('demo', '2.0.0'), update: true }
      : { source: 'upload' as const, files: pluginFiles('demo', '2.0.0'), update: true }
    vi.mocked(syncPluginRootDeps).mockRejectedValueOnce(new Error('npm failed'))
    await expect(runPluginInstall(input, options)).rejects.toThrow('npm failed')
    const ctl = new AbortController()
    await expect(runPluginInstall(input, { signal: ctl.signal, log: (line) => {
      if (line.startsWith('[step:3]')) ctl.abort()
    } })).rejects.toThrow('取消')
    expect(await readFile(join(state.rootDir, 'demo/local'), 'utf8')).toBe('local-code')
    expect(JSON.parse(await readFile(join(state.rootDir, 'demo/plugin.json'), 'utf8')).version).toBe('1.0.0')
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it('Git 更新也拒绝同版本和降级，暂存包可供重新确认', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-update-test-'))
    const options = { signal: new AbortController().signal, log: vi.fn(), replaceId: 'demo' }
    await runPluginInstall({ source: 'upload', files: pluginFiles('demo', '2.0.0') }, options)
    for (const version of ['2.0.0', '1.9.0']) {
      const input = { ...await prepareGit('demo', version), update: true }
      await expect(runPluginInstall(input, options)).rejects.toThrow('没有可更新的版本')
    }
    expect(JSON.parse(await readFile(join(state.rootDir, 'demo/plugin.json'), 'utf8')).version).toBe('2.0.0')
  })

  it('检测到确认安装总共只克隆一次，安装后清理暂存目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const input = await prepareGit('git-reuse')
    await runPluginInstall(input, { signal: new AbortController().signal, log: vi.fn() })
    expect(cloneRepo).toHaveBeenCalledOnce()
    expect(await readdir(state.rootDir)).toEqual(['git-reuse'])
    expect(() => leaseGitPluginPreview(input.previewId, input.url)).toThrow('过期')
  })

  it('冲突后确认覆盖继续复用检测包，不重复克隆', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const input = await prepareGit('git-replace')
    const target = join(state.rootDir, 'git-replace')
    await mkdir(target)
    await writeFile(join(target, 'old'), 'old')
    const options = { signal: new AbortController().signal, log: vi.fn() }
    await expect(runPluginInstall(input, options)).rejects.toThrow('[plugin-conflict:git-replace]')
    expect(await readdir(target)).toEqual(['old'])
    await runPluginInstall(input, { ...options, replaceId: 'git-replace' })
    expect(cloneRepo).toHaveBeenCalledOnce()
    expect(await readdir(state.rootDir)).toEqual(['git-replace'])
    expect(await readdir(target)).toEqual(['index.ts', 'plugin.json'])
  })

  it('安装时取消会清理暂存包及新目录，等待回滚完成才退出', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const input = await prepareGit('git-cancel')
    const ctl = new AbortController()
    await expect(runPluginInstall(input, {
      signal: ctl.signal,
      log: line => { if (line.startsWith('[step:3]')) ctl.abort() }
    })).rejects.toThrow('取消')
    expect(cloneRepo).toHaveBeenCalledOnce()
    expect(await readdir(state.rootDir)).toEqual([])
  })

  it('暂存包丢失时要求重新检测，绝不偷偷再次克隆', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    await expect(runPluginInstall({ source: 'git', url: 'https://example.com/plugin.git', previewId: 'missing' }, {
      signal: new AbortController().signal, log: vi.fn()
    })).rejects.toThrow('重新检测')
    expect(cloneRepo).not.toHaveBeenCalled()
    expect(await readdir(state.rootDir)).toEqual([])
  })
  it('Git 检测后仓库变动时拒绝安装，不留下目标目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    vi.mocked(cloneRepo).mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' })
    vi.mocked(gitOrThrow).mockResolvedValueOnce('new-revision\n')
    await expect(runPluginInstall(
      { source: 'git', url: 'https://example.com/plugin.git', revision: 'confirmed-revision' },
      { signal: new AbortController().signal, log: vi.fn() }
    )).rejects.toThrow('仓库在检测后发生变化')
    expect(await readdir(state.rootDir)).toEqual([])
  })

  it('Git 提交未变化时安装已经确认的插件', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    vi.mocked(cloneRepo).mockImplementationOnce(async ({ destDir }) => {
      for (const file of pluginFiles('git-demo')) await writeFile(join(destDir, file.path), Buffer.from(file.content, 'base64'))
      return { code: 0, stdout: '', stderr: '' }
    })
    vi.mocked(gitOrThrow).mockResolvedValueOnce('confirmed-revision\n')
    await runPluginInstall(
      { source: 'git', url: 'https://example.com/plugin.git', revision: 'confirmed-revision' },
      { signal: new AbortController().signal, log: vi.fn() }
    )
    expect(await readdir(state.rootDir)).toEqual(['git-demo'])
  })
  it('上传插件成功：打完 1-4 步骤标记，目录落在用户根并清理临时目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const logs: string[] = []
    await runPluginInstall(
      { source: 'upload', files: pluginFiles('demo-ok') },
      { signal: new AbortController().signal, log: (line) => logs.push(line) }
    )
    const stepMarks = logs.filter((line) => line.startsWith('[step:'))
    expect(stepMarks.map((line) => line.slice(0, 8))).toEqual([
      '[step:1]',
      '[step:2]',
      '[step:3]',
      '[step:4]'
    ])
    expect(await readdir(join(state.rootDir, 'demo-ok'))).toContain('plugin.json')
    expect(await readdir(state.rootDir)).toEqual(['demo-ok'])
  })

  it('清单缺失（缺 plugin.json）：失败并撤回临时目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const logs: string[] = []
    await expect(
      runPluginInstall(
        { source: 'upload', files: [{ path: 'index.ts', content: Buffer.from('x').toString('base64') }] },
        { signal: new AbortController().signal, log: (line) => logs.push(line) }
      )
    ).rejects.toThrow()
    expect(logs[0]).toContain('[step:1]')
    expect(await readdir(state.rootDir)).toEqual([])
  })

  it('残留目录默认不动，仅确认同一 ID 后才整目录替换', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const target = join(state.rootDir, 'demo')
    await mkdir(target)
    await writeFile(join(target, 'old'), 'old')
    const input = { source: 'upload' as const, files: pluginFiles('demo') }
    const opts = { signal: new AbortController().signal, log: vi.fn() }
    await expect(runPluginInstall(input, opts)).rejects.toThrow('[plugin-conflict:demo]')
    await expect(runPluginInstall(input, { ...opts, replaceId: 'other' })).rejects.toThrow()
    expect(await readdir(target)).toEqual(['old'])
    vi.mocked(invalidatePluginRuntime).mockClear()
    const commit = vi.fn()
    await runPluginInstall(input, { ...opts, replaceId: 'demo', commit })
    expect(invalidatePluginRuntime).toHaveBeenNthCalledWith(1, 'demo', { restart: false })
    expect(invalidatePluginRuntime).toHaveBeenLastCalledWith('demo', { strict: true })
    expect(commit).toHaveBeenCalledOnce()
    expect(await readdir(target)).toEqual(['index.ts', 'plugin.json'])
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it('提交前刷新期间不允许卸载，提交失败恢复旧目录并释放锁', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const input = { source: 'upload' as const, files: pluginFiles('demo') }
    const opts = { signal: new AbortController().signal, log: vi.fn() }
    await runPluginInstall(input, opts)
    await writeFile(join(state.rootDir, 'demo', 'old'), 'old')
    await expect(runPluginInstall(input, { ...opts, replaceId: 'demo', commit() {
      expect(editingPlugin('demo')).toBe(true)
      expect(() => beginPluginEdit('DEMO')).toThrow()
      throw new Error('commit failed')
    } })).rejects.toThrow('commit failed')
    expect(editingPlugin('demo')).toBe(false)
    expect(await readdir(join(state.rootDir, 'demo'))).toContain('old')
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it('覆盖安装依赖失败，保留旧版本及本地文件', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const opts = { signal: new AbortController().signal, log: vi.fn() }
    const input = { source: 'upload' as const, files: pluginFiles('demo') }
    await runPluginInstall(input, opts)
    await writeFile(join(state.rootDir, 'demo', 'local'), 'local')
    vi.mocked(syncPluginRootDeps).mockRejectedValueOnce(new Error('npm failed'))
    await expect(runPluginInstall(input, { ...opts, replaceId: 'demo' })).rejects.toThrow('npm failed')
    expect(await readdir(join(state.rootDir, 'demo'))).toContain('local')
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it('目标目录属于不同 ID 时即使确认也不能删除', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const target = join(state.rootDir, 'demo')
    await mkdir(target)
    for (const file of pluginFiles('other')) await writeFile(join(target, file.path), file.content, 'base64')
    await expect(runPluginInstall({ source: 'upload', files: pluginFiles('demo') }, {
      replaceId: 'demo', signal: new AbortController().signal, log: vi.fn()
    })).rejects.toThrow('不是可覆盖')
    expect(await readdir(target)).toContain('plugin.json')
  })

  it('覆盖时取消，必须恢复原目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const target = join(state.rootDir, 'demo')
    await mkdir(target)
    await writeFile(join(target, 'old'), 'old')
    const ctl = new AbortController()
    await expect(runPluginInstall({ source: 'upload', files: pluginFiles('demo') }, {
      replaceId: 'demo', signal: ctl.signal,
      log: line => { if (line.startsWith('[step:3]')) ctl.abort() }
    })).rejects.toThrow('取消')
    expect(await readdir(target)).toEqual(['old'])
    expect(await readdir(state.rootDir)).toEqual(['demo'])
  })

  it('signal 已取消：立即中止且不留任何目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const controller = new AbortController()
    controller.abort()
    await expect(
      runPluginInstall(
        { source: 'upload', files: pluginFiles('demo-cancel') },
        { signal: controller.signal, log: () => {} }
      )
    ).rejects.toThrow()
    expect(await readdir(state.rootDir)).toEqual([])
  })
})
