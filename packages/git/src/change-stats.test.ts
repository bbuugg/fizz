/** 防回归：部分暂存的两组行数独立，NUL 协议不误拆重命名 / 特殊路径，未跟踪文件有界读取且失败不伪造零行。 */
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import type { GitChange } from './types'
import type { GitExec } from './git-panel'
import { addChangeStats, parseNumstatZ } from './change-stats'

describe('parseNumstatZ', () => {
  it('原样保留中文、空格、tab、换行和包含箭头的路径，重命名取新路径', () => {
    const output = ['12\t3\t目录/a => b\t说明\n.ts', '-\t-\timage.png', '0\t0\t', 'old/name.ts', 'new/name.ts', ''].join('\0')
    expect([...parseNumstatZ(output)]).toEqual([
      ['目录/a => b\t说明\n.ts', { insertions: 12, deletions: 3, binary: false }],
      ['image.png', { insertions: 0, deletions: 0, binary: true }],
      ['new/name.ts', { insertions: 0, deletions: 0, binary: false }]
    ])
  })

  it('空输出和不完整 / 非法的记录不给假数字', () => {
    expect([...parseNumstatZ('')]).toEqual([])
    expect([...parseNumstatZ(['bad', 'x\t1\ta.ts', '1\t-1\tb.ts', '1\t2\t', 'old', ''].join('\0'))]).toEqual([])
  })
})

describe('addChangeStats', () => {
  it('只发两条批量统计命令，部分暂存互不混淆，并限制到工作区子树', async () => {
    const changes: GitChange[] = [
      { path: 'src/a.ts', index: 'M', worktree: 'M' },
      { path: 'src/new.ts', origPath: 'src/old.ts', index: 'R', worktree: '.' }
    ]
    const exec = vi.fn<GitExec>(async (_cwd, args) => ({ ok: true, stderr: '', stdout: args.includes('--cached')
      ? ['8\t2\tsrc/a.ts', '0\t0\t', 'src/old.ts', 'src/new.ts', ''].join('\0')
      : '3\t1\tsrc/a.ts\0' }))
    const result = await addChangeStats('/repo', changes, { exec, prefix: 'src/' })
    expect(result[0]).toMatchObject({
      indexStat: { insertions: 8, deletions: 2, binary: false },
      worktreeStat: { insertions: 3, deletions: 1, binary: false }
    })
    expect(result[1]?.indexStat).toEqual({ insertions: 0, deletions: 0, binary: false })
    expect(result[1]?.worktreeStat).toBeUndefined()
    expect(changes[0]?.indexStat).toBeUndefined()
    expect(exec).toHaveBeenCalledTimes(2)
    for (const [, args] of exec.mock.calls) {
      expect(args).toEqual(expect.arrayContaining(['--numstat', '-z', '--no-ext-diff', '--no-textconv', '--ignore-cr-at-eol']))
      expect(args.slice(-2)).toEqual(['--', ':(literal)src/'])
      expect(args).not.toContain('HEAD') // unborn 分支也能统计暂存新增
    }
  })

  it('独立处理统计失败，不让状态列表失败或显示 +0 −0', async () => {
    const exec = vi.fn<GitExec>(async (_cwd, args) => {
      if (args.includes('--cached')) throw new Error('unavailable')
      return { ok: false, stdout: '', stderr: 'failed' }
    })
    const changes: GitChange[] = [{ path: 'a.ts', index: 'M', worktree: 'M' }]
    expect(await addChangeStats('/repo', changes, { exec })).toEqual(changes)
  })

  it('空列表不跑统计命令', async () => {
    const exec = vi.fn<GitExec>()
    expect(await addChangeStats('/repo', [], { exec })).toEqual([])
    expect(exec).not.toHaveBeenCalled()
  })

  it('未跟踪的空文件、末行无换行、二进制正确统计；大文件 / 目录 / 读取失败不显示假数字', async () => {
    const files = new Map([
      ['empty', Buffer.from('')], ['text', Buffer.from('a\nb\n')],
      ['no-eol', Buffer.from('a\nb')], ['binary', Buffer.from([1, 0, 2])]
    ])
    const backend = {
      join: (_root: string, path: string) => path,
      stat: vi.fn(async (path: string) => ({ type: path === 'dir' ? 'directory' : 'file', size: path === 'large' ? 2 ** 21 : files.get(path)?.length ?? 1 })),
      readFile: vi.fn(async (path: string) => {
        if (!files.has(path)) throw new Error('gone')
        return files.get(path)!
      })
    } as unknown as WorkspaceBackend
    const changes = [...files.keys(), 'large', 'dir', 'gone'].map((path) => ({ path, index: '?', worktree: '?' }))
    const exec = vi.fn<GitExec>()
    const result = await addChangeStats('/repo', changes, { exec, backend })
    expect(result.map((change) => change.worktreeStat)).toEqual([
      { insertions: 0, deletions: 0, binary: false },
      { insertions: 2, deletions: 0, binary: false },
      { insertions: 2, deletions: 0, binary: false },
      { insertions: 0, deletions: 0, binary: true }, undefined, undefined, undefined
    ])
    expect(backend.readFile).not.toHaveBeenCalledWith('large', expect.anything())
    expect(backend.readFile).not.toHaveBeenCalledWith('dir', expect.anything())
    expect(exec).not.toHaveBeenCalled()
  })

  it('批量未跟踪扫描限制并发、文件数与总读取字节，不因新仓库卡住列表', async () => {
    let active = 0
    let peak = 0
    const backend = {
      join: (_root: string, path: string) => path,
      stat: vi.fn(async () => ({ type: 'file', size: 1024 * 1024 })),
      readFile: vi.fn(async () => {
        active += 1
        peak = Math.max(peak, active)
        await Promise.resolve()
        active -= 1
        return Buffer.from('x')
      })
    } as unknown as WorkspaceBackend
    const changes = Array.from({ length: 150 }, (_, index) => ({ path: `file-${index}`, index: '?', worktree: '?' }))
    const result = await addChangeStats('/repo', changes, { backend })
    expect(backend.stat).toHaveBeenCalledTimes(100)
    expect(backend.readFile).toHaveBeenCalledTimes(8)
    expect(peak).toBeLessThanOrEqual(4)
    expect(result.filter((change) => change.worktreeStat)).toHaveLength(8)
    expect(result).toHaveLength(150)
  })
})
