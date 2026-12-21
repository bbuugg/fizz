/** 图片差异的只读快照：用 Git 对象 ID 读 blob，工作区经 backend；不 checkout、不创建临时文件。 */
import type { GitExec } from './git-panel'
import { isSafeRev } from './git-panel'
import { assertGitPath, parseWorkbenchFiles, type GitFileBackend } from './workbench'
import type { GitImageDiff, GitImageSide, GitWorkbenchQuery } from './workbench-types'

export const MAX_GIT_IMAGE_BYTES = 8 * 1024 * 1024
const MIMES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp', avif: 'image/avif', apng: 'image/apng', tif: 'image/tiff', tiff: 'image/tiff'
}
export function gitImageMime(path: string): string | undefined {
  return MIMES[path.split('.').pop()?.toLowerCase() ?? '']
}
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function readGitImageDiff(root: string, query: GitWorkbenchQuery, exec: GitExec, backend: GitFileBackend): Promise<GitImageDiff> {
  const path = query.path ?? ''
  assertGitPath(path)
  if (path.includes('\\') || path.split('/').some(part => !part || part === '.')) throw new Error('图片路径必须是仓库内的标准相对路径')
  if (!gitImageMime(path)) throw new Error('不支持的图片格式')
  const run = async (args: string[]) => {
    const result = await exec(root, args)
    if (!result.ok) throw new Error(result.stderr || 'Git 图片读取失败')
    return result.stdout
  }
  const resolveCommit = async (ref: string, unborn = false): Promise<string> => {
    if (ref === 'EMPTY_TREE') return ref
    if (!isSafeRev(ref)) throw new Error('提交引用不合法')
    const result = await exec(root, ['rev-parse', '--verify', `${ref}^{commit}`])
    if (!result.ok) {
      // 新仓库已暂存图片：没有 HEAD 是正常的，但 Git / 连接失败不是「新增文件」。
      if (unborn && ref === 'HEAD') {
        await run(['rev-parse', '--git-dir'])
        const head = await exec(root, ['symbolic-ref', '--quiet', 'HEAD'])
        if (head.ok && head.stdout.trim().startsWith('refs/heads/')) return 'EMPTY_TREE'
      }
      throw new Error(result.stderr || '提交引用不存在')
    }
    const id = result.stdout.trim()
    if (!/^[a-f0-9]{40,64}$/.test(id)) throw new Error('提交引用不合法')
    return id
  }
  const compare = query.from !== undefined || query.to !== undefined
  const afterRef = compare ? await resolveCommit(query.to ?? 'HEAD') : query.staged ? 'INDEX' : 'WORKTREE'
  const beforeRef = compare
    ? query.from === 'FIRST_PARENT'
      ? (await run(['show', '-s', '--format=%P', afterRef])).trim().split(' ')[0] || 'EMPTY_TREE'
      : await resolveCommit(query.from ?? 'HEAD')
    : query.staged ? await resolveCommit('HEAD', true) : 'INDEX'
  let oldPath = path
  // 对完整范围做 rename 检测，再按新路径认领；只给新路径会让 Git 把重命名退化成新增。
  if (beforeRef !== 'EMPTY_TREE') {
    const revisions = compare ? [beforeRef, afterRef] : query.staged ? ['--cached', beforeRef] : []
    const names = await run(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '--name-status', '-z', ...revisions, '--'])
    oldPath = parseWorkbenchFiles(names).find(file => file.path === path)?.oldPath ?? path
    assertGitPath(oldPath)
    if (oldPath.includes('\\') || oldPath.split('/').some(part => !part || part === '.')) throw new Error('图片路径必须是仓库内的标准相对路径')
  }
  const readSide = async (file: string, revision: string): Promise<GitImageSide> => {
    const base = { path: file, revision }
    const mime = gitImageMime(file)
    if (revision === 'EMPTY_TREE') return { ...base, state: 'missing' }
    try {
      let bytes: Buffer
      let size: number
      if (revision === 'WORKTREE') {
        if (!backend.stat || !backend.readDir) throw new Error('文件后端不支持图片读取')
        // 拒绝每一级符号链接，不能借新接口把仓库外的文件当成图片读出来。
        const segments = file.split('/')
        for (let index = 0; index < segments.length; index++) {
          const entries = await backend.readDir(backend.join(root, ...segments.slice(0, index)))
          const entry = entries.find(item => item.name === segments[index])
          if (!entry) return { ...base, state: 'missing' }
          if (entry.type === 'symlink') return { ...base, state: 'unsupported', error: '符号链接不能作为图片预览' }
        }
        const absolute = backend.join(root, file)
        const stat = await backend.stat(absolute)
        if (!stat) return { ...base, state: 'missing' }
        if (stat.type !== 'file') return { ...base, state: 'unsupported', error: '不是普通图片文件' }
        size = stat.size
        if (size > MAX_GIT_IMAGE_BYTES) return { ...base, size, state: 'too-large' }
        bytes = await backend.readFile(absolute, { maxBytes: MAX_GIT_IMAGE_BYTES })
      } else {
        const raw = revision === 'INDEX'
          ? await run(['--literal-pathspecs', 'ls-files', '--stage', '-z', '--', file])
          : await run(['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', revision, '--', file])
        const entry = raw.split('\0').find(item => item.slice(item.indexOf('\t') + 1) === file)
        if (!entry) return { ...base, state: 'missing' }
        const meta = /^(\d{6}) (?:blob )?([a-f0-9]{40,64})(?: (\d))?\t/.exec(entry)
        if (!meta || !['100644', '100755'].includes(meta[1]) || (revision === 'INDEX' && meta[3] !== '0')) {
          return { ...base, state: 'unsupported', error: '符号链接或冲突文件不能作为普通图片预览' }
        }
        const id = meta[2]
        size = Number((await run(['cat-file', '-s', id])).trim())
        if (!Number.isSafeInteger(size) || size < 0) throw new Error('图片大小不合法')
        if (size > MAX_GIT_IMAGE_BYTES) return { ...base, size, state: 'too-large' }
        const result = await exec(root, ['cat-file', 'blob', id], { binary: true })
        if (!result.ok) throw new Error(result.stderr || 'Git 图片读取失败')
        bytes = Buffer.from(result.stdout, 'base64')
        if (bytes.length !== size) throw new Error('Git 图片数据不完整')
      }
      if (bytes.length > MAX_GIT_IMAGE_BYTES) return { ...base, size: bytes.length, state: 'too-large' }
      if (!mime) return { ...base, size, state: 'unsupported', error: '不支持的图片格式' }
      if (bytes.subarray(0, 100).toString('utf8').startsWith('version https://git-lfs.github.com/spec/')) {
        return { ...base, size, state: 'unsupported', error: '此版本只有 Git LFS 指针，请先获取实际图片' }
      }
      // SVG 只通过 img 的 data URL 展示，绝不能插入 HTML / iframe / object 执行文档内容。
      return { ...base, state: 'ready', mime, size: bytes.length, dataUrl: `data:${mime};base64,${bytes.toString('base64')}` }
    } catch (error) { return { ...base, state: 'error', error: messageOf(error) } }
  }
  // 串行取两侧，限制 base64 / 原始字节同驻内存的峰值（远端也不同时开两条大输出）。
  const before = await readSide(oldPath, beforeRef)
  let after = await readSide(path, afterRef)
  // stash --include-untracked 把新文件放在第三父提交，不在 stash 主树里。
  if (after.state === 'missing' && /^(?:stash@\{\d+\}|refs\/stash)$/.test(query.to ?? '')) {
    const parents = (await run(['show', '-s', '--format=%P', afterRef])).trim().split(' ')
    if (parents[2] && /^[a-f0-9]{40,64}$/.test(parents[2])) after = await readSide(path, parents[2])
  }
  return { before, after }
}
