/** 防回归：Git 面板不能污染手动终端的环境；正确解析命令输出并保留远端执行入口。 */
import { describe, expect, it, vi } from 'vitest'
const simpleGitSpy = vi.hoisted(() => vi.fn())
vi.mock('simple-git', () => ({ simpleGit: simpleGitSpy }))
import {
  commitShow,
  git,
  gitLog,
  gitPanel,
  localGitExec,
  parseTagRefs,
  parseBranchRefs,
  parseLogOutput,
  parseRemoteV,
  type GitExec
} from './git-panel'

describe('Git 提示隔离', () => {
  it('加载面板不改变宿主环境，仅面板子进程禁用提示并过滤受控变量', async () => {
    vi.stubEnv('GIT_TERMINAL_PROMPT', undefined)
    vi.stubEnv('HTTPS_PROXY', 'http://proxy.invalid')
    vi.stubEnv('EDITOR', 'vim')
    vi.stubEnv('GIT_DIR', '/other')
    try {
      vi.resetModules()
      const panel = await import('./git-panel')
      expect(process.env.GIT_TERMINAL_PROMPT).toBeUndefined()
      vi.stubEnv('GIT_TERMINAL_PROMPT', '1')
      const env = vi.fn()
      simpleGitSpy.mockReturnValueOnce({ env })
      panel.gitPanel(process.cwd())
      expect(env).toHaveBeenCalledWith(expect.objectContaining({ GIT_TERMINAL_PROMPT: '0', HTTPS_PROXY: 'http://proxy.invalid' }))
      expect(env.mock.calls[0]?.[0]).not.toHaveProperty('EDITOR')
      expect(env.mock.calls[0]?.[0]).not.toHaveProperty('GIT_DIR')
      expect(process.env.GIT_TERMINAL_PROMPT).toBe('1')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('binary Git blob', () => {
  it('使用 binaryCatFile，绝不把图像当 raw UTF-8 字符串读', async () => {
    const bytes = Buffer.from([0x89, 0xff, 0, 0x80])
    const client = { env: vi.fn(), outputHandler: vi.fn(), binaryCatFile: vi.fn(async () => bytes), raw: vi.fn() }
    simpleGitSpy.mockReturnValueOnce(client)
    const result = await localGitExec(process.cwd(), ['cat-file', 'blob', 'a'.repeat(40)], { binary: true })
    expect(result.ok).toBe(true)
    expect(Buffer.from(result.stdout, 'base64')).toEqual(bytes)
    expect(client.binaryCatFile).toHaveBeenCalledWith(['blob', 'a'.repeat(40)])
    expect(client.raw).not.toHaveBeenCalled()
  })
})

/**
 * 远端工作区的 Git 面板把命令原样发到 SSH 主机上跑（见 `apps/server/.../git-exec.ts`），
 * 因此 `git remote -v` / `git log` 的输出要由本包自己解析。这两条在本地链路上也走同一份
 * 解析，所以本地与远端的面板行为不会分叉。
 */
describe('parseRemoteV', () => {
  it('同名远端取 fetch 地址，push 行不覆盖', () => {
    const out = parseRemoteV(
      [
        'origin\thttps://example.com/fetch.git (fetch)',
        'origin\tgit@example.com:push.git (push)',
        'upstream\t/tmp/upstream (fetch)'
      ].join('\n')
    )
    expect(out).toEqual([
      { name: 'origin', url: 'https://example.com/fetch.git' },
      { name: 'upstream', url: '/tmp/upstream' }
    ])
  })

  it('只有 push 行时退回 push 地址；坏行忽略', () => {
    expect(parseRemoteV('origin\t/tmp/only-push (push)\n乱七八糟')).toEqual([
      { name: 'origin', url: '/tmp/only-push' }
    ])
  })

  it('空输出（没配远端）是空列表', () => {
    expect(parseRemoteV('')).toEqual([])
  })
})

describe('parseLogOutput', () => {
  it('按 %x1f 切字段，空行忽略', () => {
    const line =
      'a'.repeat(40) + '\u001f' + 'aaaaaaa' + '\u001f' + '张三' + '\u001f' + '2026-11-07T10:00:00+08:00' + '\u001f' + '修复：登录失败'
    expect(parseLogOutput(`${line}\n\n`)).toEqual([
      {
        hash: 'a'.repeat(40),
        short: 'aaaaaaa',
        author: '张三',
        date: '2026-11-07T10:00:00+08:00',
        subject: '修复：登录失败'
      }
    ])
  })

  it('空仓库（git log 失败时的空 stdout）是空列表', () => {
    expect(parseLogOutput('')).toEqual([])
  })

  it('保留作者时间，同时读取作者邮箱、实际提交时间与提交者', async () => {
    const fields = ['a'.repeat(40), 'aaaaaaa', '张三', '2026-11-07T10:00:00+08:00', '修复登录', 'author@example.com', '2026-11-08T12:00:00+08:00', '李四', 'committer@example.com']
    const exec = vi.fn<GitExec>(async () => ({ ok: true, stdout: fields.join('\u001f') + '\n', stderr: '' }))
    expect(await gitLog('/srv/app', 20, exec, 40)).toEqual([{
      hash: fields[0], short: fields[1], author: fields[2], date: fields[3], subject: fields[4],
      authorEmail: fields[5], committedDate: fields[6], committer: fields[7], committerEmail: fields[8]
    }])
    const args = exec.mock.calls[0]![1]
    expect(args).toContain('--skip=40')
    expect(args.find((arg) => arg.startsWith('--format='))).toContain('%ae')
    expect(args.find((arg) => arg.startsWith('--format='))).toContain('%cI')
    expect(args.find((arg) => arg.startsWith('--format='))).toContain('%cn')
    expect(args.find((arg) => arg.startsWith('--format='))).toContain('%ce')
  })
})

describe('parseBranchRefs', () => {
  it('解析本地分支与上游领先 / 落后，没设上游的不进 tracking', () => {
    const out = [
      'main\0origin/main\0[ahead 2, behind 1]',
      'feature/x\0origin/feature/x\0[behind 3]',
      'local-only\0\0',
      'gone\0origin/gone\0[gone]',
      ''
    ].join('\n')
    expect(parseBranchRefs(out)).toEqual({
      branches: ['main', 'feature/x', 'local-only', 'gone'],
      tracking: {
        main: { upstream: 'origin/main', ahead: 2, behind: 1 },
        'feature/x': { upstream: 'origin/feature/x', ahead: 0, behind: 3 },
        gone: { upstream: 'origin/gone', ahead: 0, behind: 0, gone: true }
      }
    })
  })

  it('空输出是空清单', () => {
    expect(parseBranchRefs('')).toEqual({ branches: [], tracking: {} })
  })
})

describe('parseTagRefs', () => {
  it('读取轻量与附注标签的 commit，并跳过非 commit 标签', () => {
    const light = 'a'.repeat(40)
    const tagObject = 'b'.repeat(40)
    const peeled = 'c'.repeat(40)
    expect(parseTagRefs([
      `v1.0\0${light}\0commit\0\0`,
      `v2.0\0${tagObject}\0tag\0${peeled}\0commit`,
      `blob-tag\0${tagObject}\0blob\0\0`,
      '',
    ].join('\n'))).toEqual([
      { name: 'v1.0', commit: light },
      { name: 'v2.0', commit: peeled },
    ])
  })
})

describe('commitShow 元信息', () => {
  it('完整保留多行说明和作者 / 提交者身份，不把正文中的字段分隔符当作新字段', async () => {
    const body = '修复分页\n\n保留正文中的\u001f与中文 <tag>\nSigned-off-by: 张三 <author@example.com>\n'
    const meta = ['a'.repeat(40), 'aaaaaaa', '张三', '2026-11-07T10:00:00+08:00', '修复登录', 'author@example.com', '2026-11-08T12:00:00+08:00', '李四', 'committer@example.com', body].join('\0') + '\0\n'
    const exec = vi.fn<GitExec>(async (_cwd, args) => ({
      ok: true,
      stdout: args.includes('-s') ? meta : '',
      stderr: ''
    }))
    expect(await commitShow('/srv/app', 'HEAD', exec)).toEqual({
      hash: 'a'.repeat(40), short: 'aaaaaaa', author: '张三', date: '2026-11-07T10:00:00+08:00', subject: '修复登录',
      authorEmail: 'author@example.com', committedDate: '2026-11-08T12:00:00+08:00',
      committer: '李四', committerEmail: 'committer@example.com', body,
      files: [], diff: ''
    })
    expect(exec).toHaveBeenCalledTimes(4)
    const args = exec.mock.calls.find(([, args]) => args.includes('-s'))![1]
    const format = args.find((arg) => arg.startsWith('--format='))!
    for (const field of ['%ae', '%cI', '%cn', '%ce', '%b', '%x00']) expect(format).toContain(field)
  })

  it('单行提交没有正文，文件状态与增删统计保持原样', async () => {
    const exec = vi.fn<GitExec>(async (_cwd, args) => ({
      ok: true,
      stdout: args.includes('-s')
        ? ['a'.repeat(40), 'aaaaaaa', '张三', '2026-11-07T10:00:00+08:00', '修复登录', '', '', '', '', ''].join('\0') + '\0\n'
        : args.includes('--name-status') ? 'M\tapp.ts\n'
          : args.includes('--numstat') ? '3\t1\tapp.ts\n' : 'diff text',
      stderr: ''
    }))
    const result = await commitShow('/srv/app', 'HEAD', exec)
    expect(result.subject).toBe('修复登录')
    expect(result.body).toBe('')
    expect(result.files).toEqual([{ path: 'app.ts', status: 'M', insertions: 3, deletions: 1, binary: false }])
    expect(result.diff).toBe('diff text')
  })
})

describe('git 的可注入执行层', () => {
  it('simple-git 放行 workbench 跳过交互编辑器用的 core.editor / sequence.editor', () => {
    simpleGitSpy.mockReturnValue({ env: vi.fn(), outputHandler: vi.fn(), raw: vi.fn() })
    gitPanel(process.cwd())
    expect(simpleGitSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        allowConfig: expect.arrayContaining(['core.editor', 'sequence.editor'])
      })
    )
  })

  it('传给 git() 的 exec 就是唯一执行入口（远端注入点）', async () => {
    const exec = vi.fn<GitExec>(async () => ({ ok: true, stdout: 'ok', stderr: '' }))
    const res = await git('/srv/app', ['status'], exec)
    expect(exec).toHaveBeenCalledWith('/srv/app', ['status'])
    expect(res).toEqual({ ok: true, stdout: 'ok', stderr: '' })
  })
})
