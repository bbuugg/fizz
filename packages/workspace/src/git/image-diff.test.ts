/** 防回归：图片 diff 读取真实 Git blob / 暂存区 / 工作区，保留二进制字节，区分缺失与读取失败；全 mock，无真实进程。 */
import { describe, expect, it, vi } from 'vitest'
import { MAX_GIT_IMAGE_BYTES, readGitImageDiff } from './image-diff'
import type { GitExec } from './git-panel'
import type { GitFileBackend } from './workbench'

const HEAD = 'a'.repeat(40)
const OLD = 'b'.repeat(40)
const NEW = 'c'.repeat(40)
const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 254, 128])
const ok = (stdout = '') => ({ ok: true, stdout, stderr: '' })

function fixture(options: { rename?: boolean; missing?: boolean; tooLarge?: boolean; failure?: boolean; symlink?: boolean; incomplete?: boolean; unborn?: boolean } = {}) {
  const exec = vi.fn<GitExec>(async (_root, args, opts) => {
    if (args[0] === 'rev-parse') return options.unborn && args[2] === 'HEAD^{commit}' ? { ok: false, stdout: '', stderr: 'no HEAD' } : ok(args.includes('--git-dir') ? '.git' : HEAD)
    if (args[0] === 'symbolic-ref') return ok('refs/heads/main')
    if (args[0] === 'diff') return ok(options.rename ? 'R100\0old.png\0new.png\0' : 'M\0new.png\0')
    if (args[0] === '--literal-pathspecs') {
      if (options.failure) return { ok: false, stdout: '', stderr: 'connection failed' }
      if (options.missing) return ok('')
      const path = args.at(-1)!
      return ok(args[1] === 'ls-files' ? `100644 ${NEW} 0\t${path}\0` : `100644 blob ${OLD}\t${path}\0`)
    }
    if (args[0] === 'cat-file' && args[1] === '-s') return ok(String(options.tooLarge ? MAX_GIT_IMAGE_BYTES + 1 : bytes.length))
    if (args[0] === 'cat-file' && args[1] === 'blob') {
      expect(opts?.binary).toBe(true)
      return ok((options.incomplete ? bytes.subarray(0, 3) : bytes).toString('base64'))
    }
    if (args[0] === 'show') return ok('')
    throw new Error(`unexpected ${args.join(' ')}`)
  })
  const backend: GitFileBackend = {
    join: (...parts) => parts.join('/'),
    readDir: vi.fn(async () => [{ name: 'new.png', type: options.symlink ? 'symlink' : 'file' }]),
    stat: vi.fn(async () => ({ type: 'file', size: options.tooLarge ? MAX_GIT_IMAGE_BYTES + 1 : bytes.length })),
    readFile: vi.fn(async () => bytes), writeFile: vi.fn(), remove: vi.fn()
  }
  return { exec, backend }
}

describe('Git image comparison', () => {
  it('删除图片的工作区一侧缺失，不读不存在文件；旧图仍可预览', async () => {
    const f = fixture()
    f.backend.readDir = vi.fn(async () => [])
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'new.png' }, f.exec, f.backend)
    expect(image.before.state).toBe('ready')
    expect(image.after.state).toBe('missing')
    expect(f.backend.readFile).not.toHaveBeenCalled()
  })
  it('父目录符号链接也被拒绝，不能借目录跳出仓库', async () => {
    const f = fixture()
    f.backend.readDir = vi.fn(async () => [{ name: 'linked', type: 'symlink' }])
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'linked/new.png' }, f.exec, f.backend)
    expect(image.after.state).toBe('unsupported')
    expect(f.backend.readFile).not.toHaveBeenCalled()
  })
  it('Git LFS 指针明确报尚无实际图片，不拿指针去做解码', async () => {
    const f = fixture()
    const pointer = Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:placeholder\nsize 123\n')
    f.backend.stat = vi.fn(async () => ({ type: 'file', size: pointer.length }))
    f.backend.readFile = vi.fn(async () => pointer)
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'new.png' }, f.exec, f.backend)
    expect(image.after.state).toBe('unsupported')
    expect(image.after.error).toContain('LFS')
  })
  it('SVG/GIF 保留原始字节与媒体类型，不转换、不执行 SVG 文档', async () => {
    for (const [path, mime] of [['new.svg', 'image/svg+xml'], ['new.gif', 'image/gif']]) {
      const f = fixture()
      f.backend.readDir = vi.fn(async () => [{ name: path, type: 'file' }])
      const image = await readGitImageDiff('/repo', { view: 'image', path }, f.exec, f.backend)
      expect(image.after.mime).toBe(mime)
      expect(image.after.dataUrl).toBe(`data:${mime};base64,${bytes.toString('base64')}`)
    }
  })
  it('stash -u 的新增图片读取第三父提交，不误报成双侧缺失', async () => {
    const f = fixture()
    const fallback = f.exec.getMockImplementation()!
    f.exec.mockImplementation(async (root, args, opts) => {
      if (args[0] === 'show') return ok(`${OLD} ${HEAD} ${NEW}`)
      if (args[1] === 'ls-tree' && args[4] !== NEW) return ok('')
      return fallback(root, args, opts)
    })
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'new.png', from: 'stash@{0}^1', to: 'stash@{0}' }, f.exec, f.backend)
    expect(image.before.state).toBe('missing')
    expect(image.after).toMatchObject({ state: 'ready', revision: NEW })
  })
  it('未暂存用 INDEX → WORKTREE，无损传二进制，不回退 HEAD 掩盖新增', async () => {
    const f = fixture()
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'new.png' }, f.exec, f.backend)
    expect(image.before).toMatchObject({ revision: 'INDEX', state: 'ready', size: bytes.length })
    expect(image.after).toMatchObject({ revision: 'WORKTREE', state: 'ready' })
    expect(Buffer.from(image.before.dataUrl!.split(',')[1], 'base64')).toEqual(bytes)
    expect(f.backend.readFile).toHaveBeenCalledWith('/repo/new.png', { maxBytes: MAX_GIT_IMAGE_BYTES })
    expect(f.exec.mock.calls.some(([, args]) => args[0] === 'rev-parse')).toBe(false)
  })
  it('已暂存用 HEAD → INDEX，重命名用旧路径读旧图，不读取磁盘', async () => {
    const f = fixture({ rename: true })
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'new.png', staged: true }, f.exec, f.backend)
    expect(image.before).toMatchObject({ path: 'old.png', revision: HEAD, state: 'ready' })
    expect(image.after).toMatchObject({ path: 'new.png', revision: 'INDEX', state: 'ready' })
    expect(f.backend.readFile).not.toHaveBeenCalled()
    expect(f.exec.mock.calls.some(([, args]) => args.includes('--cached'))).toBe(true)
  })
  it('提交比较解析两端 revision，不碰工作区，路径含通配符时按字面量读取', async () => {
    const f = fixture()
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'a[1].png', from: 'HEAD~1', to: 'stash@{0}' }, f.exec, f.backend)
    expect(image.before.revision).toBe(HEAD)
    expect(image.after.revision).toBe(HEAD)
    expect(f.exec.mock.calls.filter(([, args]) => args[1] === 'ls-tree').every(([, args]) => args[0] === '--literal-pathspecs')).toBe(true)
    expect(f.backend.readFile).not.toHaveBeenCalled()
  })
  it('根提交与未诞生 HEAD 的旧侧明确缺失', async () => {
    const f = fixture({ unborn: true })
    const staged = await readGitImageDiff('/repo', { view: 'image', path: 'new.png', staged: true }, f.exec, f.backend)
    expect(staged.before.state).toBe('missing')
    const initial = await readGitImageDiff('/repo', { view: 'image', path: 'new.png', from: 'FIRST_PARENT', to: HEAD }, f.exec, f.backend)
    expect(initial.before.state).toBe('missing')
  })
  it('缺失的 index 是新增，不同于连接失败', async () => {
    const f = fixture({ missing: true })
    expect((await readGitImageDiff('/repo', { view: 'image', path: 'new.png' }, f.exec, f.backend)).before.state).toBe('missing')
    const failed = fixture({ failure: true })
    expect((await readGitImageDiff('/repo', { view: 'image', path: 'new.png' }, failed.exec, failed.backend)).before).toMatchObject({ state: 'error', error: 'connection failed' })
  })
  it('超过上限时不读 blob 或文件正文', async () => {
    const f = fixture({ tooLarge: true })
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'new.png' }, f.exec, f.backend)
    expect(image.before.state).toBe('too-large')
    expect(image.after.state).toBe('too-large')
    expect(f.backend.readFile).not.toHaveBeenCalled()
    expect(f.exec.mock.calls.some(([, args]) => args[1] === 'blob')).toBe(false)
  })
  it('符号链接不跟随，二进制截断不伪装成图片', async () => {
    const f = fixture({ symlink: true, incomplete: true })
    const image = await readGitImageDiff('/repo', { view: 'image', path: 'new.png' }, f.exec, f.backend)
    expect(image.after.state).toBe('unsupported')
    expect(image.before).toMatchObject({ state: 'error', error: 'Git 图片数据不完整' })
    expect(f.backend.readFile).not.toHaveBeenCalled()
  })
  it.each(['../outside.png', '/etc/image.png', '.git/a.png', '-x.png', 'linked\\new.png'])('拒绝越界路径 %s', async (path) => {
    const f = fixture()
    await expect(readGitImageDiff('/repo', { view: 'image', path }, f.exec, f.backend)).rejects.toThrow()
    expect(f.exec).not.toHaveBeenCalled()
  })
  it('拒绝参数型 revision，不启动 git', async () => {
    const f = fixture()
    await expect(readGitImageDiff('/repo', { view: 'image', path: 'new.png', to: '--output=x', from: 'HEAD' }, f.exec, f.backend)).rejects.toThrow('不合法')
    expect(f.exec).not.toHaveBeenCalled()
  })
})
