/**
 * 防回归：Git 工作台的只读查询、块级暂存、冲突文件读写和操作状态。
 * 执行器全部注入假实现，不 spawn 真实 git。重点防：
 * - 远端/本地 backend 必须收绝对路径（相对路径会读写错文件）；
 * - 未跟踪文件在 diff 视图里要有全文 diff；
 * - 块级暂存只提交选中的单个 hunk，并校验过期指纹；
 * - merge 提交做 revert / cherry-pick 必须要求主线父提交。
 */
import { describe, expect, it } from 'vitest'
import type { GitExec, GitRun } from './git-panel'
import { gitOperationState, readGitWorkbench, selectGitHunk, writeGitWorkbench, type GitFileBackend } from './workbench'

const ok = (stdout = '', stderr = ''): GitRun => ({ ok: true, stdout, stderr })

const DIFF = [
  'diff --git a/a.ts b/a.ts',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -1,2 +1,2 @@',
  '-old',
  '+new',
  ' same',
  '@@ -5,2 +5,2 @@',
  '-x',
  '+y',
  ' tail',
  ''
].join('\n')

function memoryBackend(files: Record<string, string>) {
  const written: Record<string, string> = {}
  const removed: string[] = []
  const backend: GitFileBackend = {
    join: (...parts) => parts.join('/').replace(/\/+/g, '/'),
    readFile: async (path) => {
      const value = files[path]
      if (value === undefined) throw new Error('ENOENT')
      return Buffer.from(value)
    },
    writeFile: async (path, content) => { written[path] = content },
    remove: async (path) => { removed.push(path) }
  }
  return { backend, written, removed }
}

describe('gitOperationState', () => {
  it('rebase 结束后残留的 REBASE_HEAD 不再误判为 rebase 进行中', async () => {
    const exec: GitExec = async (_cwd, args) => {
      if (args[0] === 'diff') return ok('')
      if (args[0] === 'status') return ok('# branch.oid 111111\n# branch.head master\n# branch.upstream origin/master\n')
      if (args[0] === 'rev-parse' && args.includes('REBASE_HEAD')) return ok('222222\n')
      if (args[0] === 'rev-parse') return { ok: false, stdout: '', stderr: '' }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    await expect(gitOperationState('/repo', exec)).resolves.toEqual({ operation: null, conflicts: [] })
  })

  it('HEAD 分离且 REBASE_HEAD 存在时报告 rebase 与冲突文件', async () => {
    const exec: GitExec = async (_cwd, args) => {
      if (args[0] === 'diff') return ok('a.ts\0')
      if (args[0] === 'status') return ok('# branch.oid 111111\n# branch.head (detached)\n')
      if (args[0] === 'rev-parse' && args.includes('REBASE_HEAD')) return ok('222222\n')
      if (args[0] === 'rev-parse') return { ok: false, stdout: '', stderr: '' }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    await expect(gitOperationState('/repo', exec)).resolves.toEqual({ operation: 'rebase', conflicts: ['a.ts'] })
  })
})

describe('selectGitHunk', () => {
  it('只生成选中的单个差异块', () => {
    const patch = selectGitHunk(DIFF, 1)
    expect(patch).toContain('@@ -5,2 +5,2 @@')
    expect(patch).toContain('+y')
    expect(patch).not.toContain('+new')
  })

  it('拒绝多文件、重命名和新文件', () => {
    expect(() => selectGitHunk(`${DIFF}diff --git a/b.ts b/b.ts\n@@ -1 +1 @@\n-a\n+b\n`, 0)).toThrow('不支持')
    expect(() => selectGitHunk('diff --git a/a b/a\nrename from a\nrename to b\n', 0)).toThrow('不支持')
    expect(() => selectGitHunk('diff --git a/a b/a\nnew file mode 100644\n', 0)).toThrow('不支持')
    expect(() => selectGitHunk(DIFF, 9)).toThrow('不存在')
  })
})

describe('readGitWorkbench', () => {
  it('stash -u 第三父提交里的新增图片补进清单，查询始终用已解析的目标 ID', async () => {
    const id = 'a'.repeat(40)
    const untracked = 'b'.repeat(40)
    const seen: string[][] = []
    const exec: GitExec = async (_root, args) => {
      seen.push(args)
      if (args[0] === 'rev-parse') return ok(id)
      if (args[0] === 'diff') return ok('')
      if (args[0] === 'show') return ok(`${id} ${id} ${untracked}`)
      if (args[0] === 'ls-tree') return ok('new.png\0other.txt\0')
      throw new Error('unexpected')
    }
    const result = await readGitWorkbench('/repo', { view: 'compare', from: 'stash@{0}^1', to: 'stash@{0}', ignoreWhitespace: true }, exec, memoryBackend({}).backend)
    expect(result.files).toEqual([{ path: 'new.png', status: 'A', insertions: 0, deletions: 0, binary: true }])
    expect(seen.find(args => args[0] === 'show')?.at(-1)).toBe(id)
  })
  it('为未跟踪文件生成全文 diff，且路径是 backend 的绝对路径', async () => {
    const { backend } = memoryBackend({ '/repo/new.txt': 'one\ntwo\n' })
    let readPath = ''
    const backendWithSpy: GitFileBackend = {
      ...backend,
      readFile: async (path, opts) => { readPath = path; return backend.readFile(path, opts) }
    }
    const exec: GitExec = async (_cwd, args) => {
      if (args[0] === 'diff') return ok('')
      if (args[0] === 'ls-files') return { ok: false, stdout: '', stderr: '' }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const result = await readGitWorkbench('/repo', { view: 'diff', path: 'new.txt' }, exec, backendWithSpy)
    expect(readPath).toBe('/repo/new.txt')
    expect(result.diff).toContain('new file mode 100644')
    expect(result.diff).toContain('+one')
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('diff 与 numstat 都忽略行尾 CR，未跟踪 CRLF 文件不带行尾 CR', async () => {
    const seen: string[][] = []
    const { backend } = memoryBackend({ '/repo/new.txt': 'one\r\ntwo\r\n' })
    const exec: GitExec = async (_cwd, args) => {
      seen.push(args)
      if (args[0] === 'diff') return ok('')
      if (args[0] === 'ls-files') return { ok: false, stdout: '', stderr: '' }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const result = await readGitWorkbench('/repo', { view: 'diff', path: 'new.txt' }, exec, backend)
    expect(result.diff).toContain('+one\n+two')
    expect(result.diff).not.toContain('\r')

    await readGitWorkbench('/repo', { view: 'diff' }, exec, backend)
    const diffCalls = seen.filter((args) => args[0] === 'diff')
    expect(diffCalls.some((args) => args.includes('--numstat'))).toBe(true)
    expect(diffCalls.length).toBeGreaterThan(0)
    for (const args of diffCalls) expect(args).toContain('--ignore-cr-at-eol')
  })

  it('已跟踪但没有未暂存改动时不伪造新文件 diff', async () => {
    const { backend } = memoryBackend({})
    const exec: GitExec = async (_cwd, args) => {
      if (args[0] === 'diff') return ok('')
      if (args[0] === 'ls-files') return ok('a.ts\n')
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const result = await readGitWorkbench('/repo', { view: 'diff', path: 'a.ts' }, exec, backend)
    expect(result.diff).toBe('')
  })

  it('compare 请求用 empty tree 比较根提交，文件清单带真实增删行', async () => {
    const seen: string[][] = []
    const hash = 'b'.repeat(40)
    const exec: GitExec = async (_cwd, args) => {
      seen.push(args)
      if (args[0] === 'rev-parse') return ok(`${hash}\n`)
      if (args[0] === 'diff') return ok(args.includes('--numstat') ? '3\t1\ta.ts\0' : 'M\0a.ts\0')
      if (args[0] === 'hash-object') return ok('4b825dc642cb6eb9a060e54bf8d69288fbee4904\n')
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const result = await readGitWorkbench('/repo', { view: 'compare', from: 'EMPTY_TREE', to: 'HEAD' }, exec, memoryBackend({}).backend)
    expect(result.files).toEqual([{ status: 'M', path: 'a.ts', insertions: 3, deletions: 1, binary: false }])
    const statCommands = seen.filter((args) => args[0] === 'diff')
    expect(statCommands).toHaveLength(2)
    for (const args of statCommands) {
      expect(args).toContain('4b825dc642cb6eb9a060e54bf8d69288fbee4904')
      expect(args).toContain(hash)
      // -U20 会让 --numstat 连整段 patch 一起吐，文件清单用不到，两条都别带
      expect(args).not.toContain('-U20')
    }
  })

  it('文件清单的增删行：重命名按新路径匹配，二进制归为 binary', async () => {
    const hash = 'c'.repeat(40)
    const exec: GitExec = async (_cwd, args) => {
      if (args[0] === 'rev-parse') return ok(`${hash}\n`)
      if (args[0] === 'diff') {
        return ok(args.includes('--numstat')
          ? '2\t0\tbin.dat\x001\t1\t\x00old.ts\x00new.ts\x00-\t-\timg.png\x00'
          : 'M\0bin.dat\0R100\0old.ts\0new.ts\0M\0img.png\0')
      }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const result = await readGitWorkbench('/repo', { view: 'compare', from: hash, to: 'HEAD' }, exec, memoryBackend({}).backend)
    expect(result.files).toEqual([
      { status: 'M', path: 'bin.dat', insertions: 2, deletions: 0, binary: false },
      { status: 'R', path: 'new.ts', oldPath: 'old.ts', insertions: 1, deletions: 1, binary: false },
      { status: 'M', path: 'img.png', insertions: 0, deletions: 0, binary: true }
    ])
  })

  it('log 输出父提交与引用并支持分页和筛选', async () => {
    const seen: string[][] = []
    const lines = Array.from({ length: 51 }, (_, index) => [
      String(index).padStart(40, '0'), `c${index}`, 'Ann', '2026-01-01T00:00:00Z', `subject ${index}`,
      'a@b.c', '2026-01-01T00:00:00Z', '0'.repeat(40), 'HEAD -> main', 'Bob', 'b@b.c'
    ].join('\x1f'))
    const exec: GitExec = async (_cwd, args) => { seen.push(args); return ok(`${lines.join('\n')}\n`) }
    const result = await readGitWorkbench('/repo', { view: 'log', skip: 10, search: 'fix', author: 'ann', since: '2026-01-01', path: 'src' }, exec, memoryBackend({}).backend)
    expect(result.commits).toHaveLength(50)
    expect(result.hasMore).toBe(true)
    expect(result.commits![0].parents).toEqual(['0'.repeat(40)])
    expect(result.commits![0].refs).toEqual(['HEAD -> main'])
    expect(result.commits![0].committer).toBe('Bob')
    expect(result.commits![0].committerEmail).toBe('b@b.c')
    const args = seen[0]
    expect(args.find((arg) => arg.startsWith('--format='))).toContain('%cn')
    expect(args.find((arg) => arg.startsWith('--format='))).toContain('%ce')
    expect(args).toContain('--skip=10')
    expect(args).toContain('--grep=fix')
    expect(args).toContain('--author=ann')
    expect(args).toContain('--since=2026-01-01')
    expect(args.slice(-2)).toEqual(['--', 'src'])
  })

  it('空仓库的 log 返回空列表而不是报错', async () => {
    const exec: GitExec = async (_cwd, args) => {
      if (args[0] === 'log') return { ok: false, stdout: '', stderr: 'does not have any commits' }
      if (args[0] === 'rev-parse') return { ok: false, stdout: '', stderr: '' }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    expect(await readGitWorkbench('/repo', { view: 'log' }, exec, memoryBackend({}).backend)).toEqual({ commits: [], hasMore: false })
  })
})

describe('writeGitWorkbench', () => {
  it('块级暂存提交选中 hunk，并拒绝过期指纹', async () => {
    const patchInputs: string[] = []
    const commands: string[][] = []
    const exec: GitExec = async (_cwd, args, opts) => {
      if (args[0] === 'diff') return ok(DIFF)
      if (args[0] === 'apply') { commands.push(args); patchInputs.push(opts?.input ?? ''); return ok() }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const { backend } = memoryBackend({})
    const meta = await readGitWorkbench('/repo', { view: 'diff', path: 'a.ts' }, exec, backend)
    await expect(writeGitWorkbench('/repo', { action: 'apply-hunk', path: 'a.ts', staged: false, hunk: 1, fingerprint: 'stale' }, exec, backend)).rejects.toThrow('已经变化')
    await writeGitWorkbench('/repo', { action: 'apply-hunk', path: 'a.ts', staged: false, hunk: 1, fingerprint: meta.fingerprint! }, exec, backend)
    expect(commands[0]).toContain('--check')
    expect(commands[1]).not.toContain('--check')
    // diff 带 --ignore-cr-at-eol 后上下文行不含 \r，apply 需要 --ignore-whitespace 才能匹配 CRLF 目标行
    expect(commands[0]).toContain('--ignore-whitespace')
    expect(commands[1]).toContain('--ignore-whitespace')
    expect(patchInputs[0]).toContain('@@ -5,2 +5,2 @@')
    expect(patchInputs[0]).not.toContain('+new')
  })

  it('冲突内容按绝对路径读写，保存后 git add', async () => {
    const { backend, written } = memoryBackend({ '/repo/sub/a.ts': '<<<<<<< ours\nx\n' })
    const seen: string[][] = []
    const exec: GitExec = async (_cwd, args) => {
      seen.push(args)
      if (args[0] === 'ls-files') return ok('100644 aaa 1\tsub/a.ts\x00100644 bbb 2\tsub/a.ts\x00100644 ccc 3\tsub/a.ts\0')
      if (args[0] === 'show' && args[1] === ':1:sub/a.ts') return ok('base')
      if (args[0] === 'show' && args[1] === ':2:sub/a.ts') return ok('ours')
      if (args[0] === 'show' && args[1] === ':3:sub/a.ts') return ok('theirs')
      if (args[0] === 'add') return ok()
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    const conflict = await readGitWorkbench('/repo', { view: 'conflict', path: 'sub/a.ts' }, exec, backend)
    expect(conflict.conflict?.result).toBe('<<<<<<< ours\nx\n')
    await writeGitWorkbench('/repo', { action: 'resolve-conflict', path: 'sub/a.ts', content: 'merged\n', fingerprint: conflict.conflict!.fingerprint }, exec, backend)
    expect(written['/repo/sub/a.ts']).toBe('merged\n')
    expect(seen.at(-1)).toEqual(['add', '-A', '--', 'sub/a.ts'])
  })

  it('revert 合并提交没给主线父提交时拒绝执行', async () => {
    const seen: string[][] = []
    const exec: GitExec = async (_cwd, args) => {
      seen.push(args)
      if (args[0] === 'rev-parse') return ok(`${'a'.repeat(40)}\n`)
      if (args[0] === 'show') return ok(`111111 222222`)
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    await expect(writeGitWorkbench('/repo', { action: 'revert', ref: 'HEAD' }, exec, memoryBackend({}).backend)).rejects.toThrow('主线父提交')
    expect(seen.some((args) => args[0] === 'revert')).toBe(false)
  })

  it('fetch 可只抓取指定的远端分支，并拒绝以 - 开头的参数', async () => {
    const seen: string[][] = []
    const exec: GitExec = async (_cwd, args) => { seen.push(args); return ok() }
    await writeGitWorkbench('/repo', { action: 'fetch', remote: 'origin', branch: 'feature/x' }, exec, memoryBackend({}).backend)
    expect(seen[0]).toEqual(['fetch', '--progress', 'origin', '+refs/heads/feature/x:refs/remotes/origin/feature/x'])
    await expect(writeGitWorkbench('/repo', { action: 'fetch', remote: 'origin', branch: '--upload-pack=x' }, exec, memoryBackend({}).backend)).rejects.toThrow('不合法')
  })

  it('操作状态不符或仍有冲突时不能 continue', async () => {
    const exec: GitExec = async (_cwd, args) => {
      if (args[0] === 'diff') return ok('a.ts\0')
      if (args[0] === 'rev-parse' && args.includes('MERGE_HEAD')) return ok('merge')
      if (args[0] === 'rev-parse') return { ok: false, stdout: '', stderr: '' }
      throw new Error(`unexpected ${args.join(' ')}`)
    }
    await expect(writeGitWorkbench('/repo', { action: 'operation', operation: 'rebase', command: 'abort' }, exec, memoryBackend({}).backend)).rejects.toThrow('状态已经变化')
    await expect(writeGitWorkbench('/repo', { action: 'operation', operation: 'merge', command: 'continue' }, exec, memoryBackend({}).backend)).rejects.toThrow('先解决全部冲突')
  })
})
