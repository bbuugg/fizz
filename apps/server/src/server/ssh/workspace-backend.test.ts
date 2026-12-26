/**
 * 远端 `WorkspaceBackend` 的映射与搜索语义（mock SFTP / exec，不连真实主机）。
 *
 * 防的回归：
 * - 工具拿到的路径 / 类型 / 大小与本地 backend 同形（模型不该感到「本地 / 远端」差异）；
 * - 搜索优先 rg、缺失时回退 grep，忽略规则与文件名过滤在 JS 侧二次应用；
 * - 显式点名文件时绕过忽略规则（与本地一致）；
 * - `.gitignore` 按 mtime:size 缓存，改了要失效。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { sftpMock, execMock, sandboxMock } = vi.hoisted(() => ({
  sandboxMock: {
    remoteSandboxAvailability: vi.fn(),
    forgetRemoteSandbox: vi.fn()
  },
  sftpMock: {
    stat: vi.fn(),
    realpath: vi.fn(),
    lstat: vi.fn(),
    readlink: vi.fn(),
    list: vi.fn(),
    readFile: vi.fn(),
    writeBuffer: vi.fn(),
    mkdirs: vi.fn(),
    removePath: vi.fn(),
    rename: vi.fn()
  },
  execMock: { exec: vi.fn() }
}))

vi.mock('./sftp', () => ({ sftpService: sftpMock }))
vi.mock('./exec', () => ({ remoteExecService: execMock }))
vi.mock('./sandbox', () => sandboxMock)

import { createRemoteBackend } from './workspace-backend'

function rgLine(type: 'match' | 'context', file: string, line: number, text: string): string {
  return JSON.stringify({
    type,
    data: { path: { text: file }, line_number: line, lines: { text: `${text}\n` } }
  })
}

function execResult(over: Partial<{
  stdout: string
  stderr: string
  exitCode: number | null
  reason: 'exit' | 'timeout' | 'aborted' | 'error'
  truncated: boolean
}> = {}) {
  return {
    stdout: '',
    stderr: '',
    exitCode: 0,
    reason: 'exit' as const,
    truncated: false,
    ...over
  }
}

const searchBase = {
  pattern: 'needle',
  caseInsensitive: false,
  subPath: '',
  context: 0,
  maxResults: 200,
  maxFileBytes: 1000,
  ignore: () => false
}

beforeEach(() => {
  vi.resetAllMocks()
  sftpMock.realpath.mockImplementation(async (_host: string, path: string) => path)
  sftpMock.lstat.mockResolvedValue(null)
})

describe('路径与元信息', () => {
  it('resolve / rel / join 都按 POSIX 语义，越界抛错', () => {
    const backend = createRemoteBackend('h1', '/srv/app')
    expect(backend.kind).toBe('remote')
    expect(backend.root).toBe('/srv/app')
    expect(backend.resolve('src/a.ts')).toBe('/srv/app/src/a.ts')
    expect(() => backend.resolve('../etc/passwd')).toThrow(/越界/)
    expect(() => backend.resolve('/etc/passwd')).toThrow(/越界/)
    expect(backend.rel('/srv/app/src/a.ts')).toBe('src/a.ts')
    expect(backend.join('/srv/app', 'src', 'a.ts')).toBe('/srv/app/src/a.ts')
    expect(backend.dirname('/srv/app/src/a.ts')).toBe('/srv/app/src')
    expect(backend.basename('/srv/app/src/a.ts')).toBe('a.ts')
  })

  it('stat / readDir 映射成工具认识的形状', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'file', size: 12, mtimeMs: 99 })
    sftpMock.list.mockResolvedValue([
      { name: 'src', path: '/srv/app/src', isDir: true, size: 0, mtime: 0 },
      { name: 'a.txt', path: '/srv/app/a.txt', isDir: false, size: 3, mtime: 0 }
    ])
    const backend = createRemoteBackend('h1', '/srv/app')
    await expect(backend.stat('/srv/app/a.txt')).resolves.toEqual({
      type: 'file',
      size: 12,
      mtimeMs: 99
    })
    await expect(backend.readDir('/srv/app')).resolves.toEqual([
      { name: 'src', type: 'dir' },
      { name: 'a.txt', type: 'file', size: 3 }
    ])
  })

  it('stat 不存在返回 null', async () => {
    sftpMock.stat.mockResolvedValue(null)
    await expect(createRemoteBackend('h1', '/srv/app').stat('/srv/app/x')).resolves.toBeNull()
  })

  it('读写 / 建目录 / 删除 / 重命名都带 hostId 透传', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'file', size: 1 })
    sftpMock.readFile.mockResolvedValue(Buffer.from('x'))
    const backend = createRemoteBackend('h1', '/srv/app')
    await backend.readFile('/srv/app/a.txt', { maxBytes: 10 })
    await backend.writeFile('/srv/app/a.txt', 'x', { atomic: true })
    await backend.mkdirp('/srv/app/dir')
    await backend.remove('/srv/app/a.txt', { recursive: false, force: true })
    await backend.rename('/srv/app/a.txt', '/srv/app/b.txt')
    expect(sftpMock.readFile).toHaveBeenCalledWith('h1', '/srv/app/a.txt', { maxBytes: 10 })
    expect(sftpMock.writeBuffer).toHaveBeenCalledWith('h1', '/srv/app/a.txt', 'x', {
      atomic: true
    })
    expect(sftpMock.mkdirs).toHaveBeenCalledWith('h1', '/srv/app/dir')
    expect(sftpMock.removePath).toHaveBeenCalledWith('h1', '/srv/app/a.txt', {
      recursive: false,
      force: true
    })
    expect(sftpMock.rename).toHaveBeenCalledWith('h1', '/srv/app/a.txt', '/srv/app/b.txt')
  })
})

/** 防回归：只检查词法路径会让 SFTP 跟随项目内的链接读写工作区之外。 */
describe('远端工作区真实路径边界', () => {
  it('直接调用 backend 也不能绕过词法检查', async () => {
    const b = createRemoteBackend('h-boundary', '/srv/app')
    await expect(b.readFile('/etc/passwd')).rejects.toThrow(/越界/)
    expect(sftpMock.readFile).not.toHaveBeenCalled()
  })

  it('读、写、列表、元信息、建目录和执行目录均拒绝外部链接', async () => {
    sftpMock.realpath.mockImplementation(async (_host, path: string) => path.replace('/srv/app/link', '/outside'))
    const b = createRemoteBackend('h-boundary', '/srv/app')
    for (const operation of [
      () => b.stat('/srv/app/link/file'),
      () => b.readFile('/srv/app/link/file'),
      () => b.writeFile('/srv/app/link/file', 'secret'),
      () => b.readDir('/srv/app/link'),
      () => b.mkdirp('/srv/app/link/dir'),
      () => b.remove('/srv/app/link/file'),
      () => b.rename('/srv/app/a', '/srv/app/link/new'),
      () => b.rename('/srv/app/link/a', '/srv/app/new'),
      () => b.exec('pwd', { cwd: '/srv/app/link' }),
      () => b.search({ ...searchBase, subPath: 'link' }),
      () => b.find({ pattern: '*', subPath: 'link', maxResults: 10, ignore: () => false })
    ]) await expect(operation()).rejects.toThrow(/越界/)
    for (const fn of [sftpMock.stat, sftpMock.readFile, sftpMock.writeBuffer, sftpMock.list,
      sftpMock.mkdirs, sftpMock.removePath, sftpMock.rename, execMock.exec]) expect(fn).not.toHaveBeenCalled()
  })

  it('可以删除或重命名外部链接本身，但不能访问链接目标', async () => {
    sftpMock.realpath.mockImplementation(async (_host, path: string) => path === '/srv/app/link' ? '/outside' : path)
    const b = createRemoteBackend('h-boundary', '/srv/app')
    await b.remove('/srv/app/link', { recursive: true })
    await b.rename('/srv/app/link', '/srv/app/link2')
    expect(sftpMock.removePath).toHaveBeenCalledWith('h-boundary', '/srv/app/link', { recursive: true })
    expect(sftpMock.rename).toHaveBeenCalledWith('h-boundary', '/srv/app/link', '/srv/app/link2')
    // realpath 只披露链接元信息，供文件树正确标记 outside；不读取目标内容。
    await expect(b.realpath!('/srv/app/link')).resolves.toBe('/outside')
  })

  it('允许根目录本身为链接、允许内部链接，并实际操作解析后的路径', async () => {
    sftpMock.realpath.mockImplementation(async (_host, path: string) => path.replace('/alias', '/real/app').replace('/link/', '/src/'))
    const b = createRemoteBackend('h-alias', '/alias')
    await b.readFile('/alias/link/file')
    await b.stat('/real/app/src/file')
    expect(sftpMock.readFile).toHaveBeenCalledWith('h-alias', '/real/app/src/file', undefined)
    expect(sftpMock.stat).toHaveBeenCalledWith('h-alias', '/real/app/src/file')
  })

  it('新建多级文件检查最近存在的父目录；悬空链接和权限错误失败关闭', async () => {
    const missing = Object.assign(new Error('missing'), { code: 2 })
    sftpMock.realpath.mockImplementation(async (_host, path: string) => {
      if (path.startsWith('/srv/app/new')) throw new Error('realpath', { cause: missing })
      return path
    })
    const b = createRemoteBackend('h-new', '/srv/app')
    await b.writeFile('/srv/app/new/dir/file', 'ok')
    expect(sftpMock.writeBuffer).toHaveBeenCalledOnce()
    sftpMock.writeBuffer.mockClear()
    sftpMock.lstat.mockImplementation(async (_host, path) => path === '/srv/app/new' ? { type: 'symlink' } : null)
    await expect(b.writeFile('/srv/app/new/dir/file', 'bad')).rejects.toThrow()
    expect(sftpMock.writeBuffer).not.toHaveBeenCalled()
    sftpMock.realpath.mockRejectedValue(Object.assign(new Error('denied'), { code: 3 }))
    await expect(b.writeFile('/srv/app/file', 'bad')).rejects.toThrow('denied')
  })

  it('SFTP 会改写的歧义路径必须拒绝，不能校验一个路径而写另一个', async () => {
    const b = createRemoteBackend('h-boundary', '/srv/app')
    await expect(b.readFile('/srv/app/a\\\\b')).rejects.toThrow()
    expect(sftpMock.readFile).not.toHaveBeenCalled()
  })
})

describe('ignoreChecker', () => {
  it('读远端 .gitignore，按 mtime:size 缓存，变了就重新读', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'file', size: 8, mtimeMs: 1 })
    sftpMock.readFile.mockResolvedValue(Buffer.from('dist/\n*.log\n'))
    const backend = createRemoteBackend('h-cache', '/srv/cache')

    const ignore = await backend.ignoreChecker()
    expect(ignore('dist/a.ts', false)).toBe(true)
    expect(ignore('logs/a.log', false)).toBe(true)
    expect(ignore('src/a.ts', false)).toBe(false)
    expect(sftpMock.readFile).toHaveBeenCalledTimes(1)

    await backend.ignoreChecker()
    expect(sftpMock.readFile).toHaveBeenCalledTimes(1)

    sftpMock.stat.mockResolvedValue({ type: 'file', size: 9, mtimeMs: 2 })
    await backend.ignoreChecker()
    expect(sftpMock.readFile).toHaveBeenCalledTimes(2)
  })

  it('没有 .gitignore 时只用默认忽略目录', async () => {
    sftpMock.stat.mockResolvedValue(null)
    const ignore = await createRemoteBackend('h-none', '/srv/none').ignoreChecker()
    expect(ignore('node_modules/a.js', false)).toBe(true)
    expect(ignore('src/a.ts', false)).toBe(false)
    expect(sftpMock.readFile).not.toHaveBeenCalled()
  })
})

describe('search', () => {
  it('rg 命中的文件按路径排序，忽略规则与命中上限生效', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'dir', size: 0 })
    execMock.exec.mockResolvedValue(
      execResult({
        stdout: [
          rgLine('match', './src/b.ts', 5, 'needle two'),
          rgLine('match', './src/a.ts', 2, 'needle one'),
          rgLine('match', './dist/c.ts', 1, 'needle ignored')
        ].join('\n')
      })
    )
    const backend = createRemoteBackend('h1', '/srv/app')
    const files = await backend.search({
      ...searchBase,
      subPath: 'src',
      maxResults: 2,
      ignore: (rel) => rel.startsWith('dist/')
    })
    expect(files).toEqual([
      { file: 'src/a.ts', hits: [{ line: 2, text: 'needle one' }] },
      { file: 'src/b.ts', hits: [{ line: 5, text: 'needle two' }] }
    ])
    expect(execMock.exec).toHaveBeenCalledWith(
      'h1',
      expect.stringContaining(`'rg'`),
      { cwd: '/srv/app' }
    )
  })

  it('filePattern 按文件名过滤，context 只围绕选中的命中重建', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'dir', size: 0 })
    execMock.exec.mockResolvedValue(
      execResult({
        stdout: [
          rgLine('context', './src/a.ts', 1, 'before'),
          rgLine('match', './src/a.ts', 2, 'needle one'),
          rgLine('context', './src/a.ts', 3, 'after'),
          rgLine('match', './src/a.ts', 4, 'needle two'),
          rgLine('match', './src/a.md', 9, 'needle markdown')
        ].join('\n')
      })
    )
    const backend = createRemoteBackend('h1', '/srv/app')
    const files = await backend.search({
      ...searchBase,
      context: 1,
      filePattern: '\\.ts$'
    })
    expect(files).toEqual([
      {
        file: 'src/a.ts',
        hits: [
          { line: 2, text: 'needle one' },
          { line: 4, text: 'needle two' }
        ],
        context: [
          { line: 1, text: 'before', hit: false },
          { line: 2, text: 'needle one', hit: true },
          { line: 3, text: 'after', hit: false },
          { line: 4, text: 'needle two', hit: true }
        ]
      }
    ])
  })

  it('显式点名文件时绕过忽略规则（与本地一致）', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'file', size: 10 })
    execMock.exec.mockResolvedValue(
      execResult({ stdout: rgLine('match', './src/a.ts', 1, 'needle') })
    )
    const files = await createRemoteBackend('h1', '/srv/app').search({
      ...searchBase,
      subPath: 'src/a.ts',
      ignore: () => true
    })
    expect(files).toEqual([{ file: 'src/a.ts', hits: [{ line: 1, text: 'needle' }] }])
  })

  it('没有 rg 时回退 grep，并按需读文件补上下文', async () => {
    sftpMock.stat.mockImplementation(async (_host: string, path: string) => {
      if (path === '/srv/app' || path === '/srv/app/src') return { type: 'dir', size: 0 }
      if (path === '/srv/app/src/a.ts') return { type: 'file', size: 20 }
      return null
    })
    sftpMock.readFile.mockResolvedValue(Buffer.from('one\nneedle\nthree\n'))
    execMock.exec
      .mockResolvedValueOnce(execResult({ exitCode: 127, stderr: 'sh: rg: command not found' }))
      .mockResolvedValueOnce(execResult({ stdout: './src/a.ts\0' + '2:needle\n' }))

    const files = await createRemoteBackend('h1', '/srv/app').search({
      ...searchBase,
      subPath: 'src',
      context: 1
    })
    expect(files).toEqual([
      {
        file: 'src/a.ts',
        hits: [{ line: 2, text: 'needle' }],
        context: [
          { line: 1, text: 'one', hit: false },
          { line: 2, text: 'needle', hit: true },
          { line: 3, text: 'three', hit: false }
        ]
      }
    ])
    expect(execMock.exec).toHaveBeenCalledTimes(2)
    expect(execMock.exec.mock.calls[1][1]).toContain(`'grep'`)
  })

  it('路径不存在时明确报错', async () => {
    sftpMock.stat.mockResolvedValue(null)
    await expect(
      createRemoteBackend('h1', '/srv/app').search({ ...searchBase, subPath: 'missing' })
    ).rejects.toThrow(/路径不存在/)
  })

  it('rg 报错（退出码 2）时把远端 stderr 带回来', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'dir', size: 0 })
    execMock.exec.mockResolvedValue(execResult({ exitCode: 2, stderr: 'regex parse error' }))
    await expect(
      createRemoteBackend('h1', '/srv/app').search(searchBase)
    ).rejects.toThrow(/regex parse error/)
  })
})

describe('find', () => {
  it('NUL 分隔解析后按 glob / 忽略 / 上限过滤并排序', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'dir', size: 0 })
    execMock.exec.mockResolvedValue(
      execResult({ stdout: './src/deep/d.ts\0./dist/b.ts\0./src/c.md\0./src/a.ts\0' })
    )
    const out = await createRemoteBackend('h1', '/srv/app').find({
      pattern: '*.ts',
      subPath: '',
      maxResults: 200,
      ignore: (rel) => rel.startsWith('dist/')
    })
    expect(out).toEqual(['src/a.ts', 'src/deep/d.ts'])
    expect(execMock.exec.mock.calls[0][1]).toContain(`find '.'`)
  })

  it('显式点名文件时只检查它本身', async () => {
    sftpMock.stat.mockResolvedValue({ type: 'file', size: 1 })
    const out = await createRemoteBackend('h1', '/srv/app').find({
      pattern: '*.ts',
      subPath: 'src/a.ts',
      maxResults: 200,
      ignore: () => true
    })
    expect(out).toEqual(['src/a.ts'])
    expect(execMock.exec).not.toHaveBeenCalled()
  })
})

describe('exec', () => {
  it('执行目录落在工作区内，原样透传给执行服务', async () => {
    execMock.exec.mockResolvedValue(execResult({ stdout: 'ok' }))
    const backend = createRemoteBackend('h1', '/srv/app')
    await expect(backend.exec('ls', { cwd: '/srv/app/src' })).resolves.toMatchObject({
      stdout: 'ok'
    })
    expect(execMock.exec).toHaveBeenCalledWith('h1', 'ls', { cwd: '/srv/app/src' })
  })

  it('执行目录越界直接拒绝，不会发到远端', async () => {
    const backend = createRemoteBackend('h1', '/srv/app')
    await expect(backend.exec('ls', { cwd: '/etc' })).rejects.toThrow(/越界/)
    expect(execMock.exec).not.toHaveBeenCalled()
  })

  it('带沙箱策略时把命令包进远端 bwrap，并按方言归因拒绝', async () => {
    sandboxMock.remoteSandboxAvailability.mockResolvedValue({ available: true })
    execMock.exec.mockResolvedValue(
      execResult({ exitCode: 1, stderr: 'bash: /etc/x: Read-only file system\n' })
    )
    const backend = createRemoteBackend('h1', '/srv/app')
    const result = await backend.exec('rm /etc/x', {
      sandbox: { mode: 'workspace-write', workspaceRoot: '/srv/app' }
    })

    const [, script] = execMock.exec.mock.calls[0] as [string, string]
    expect(script.startsWith('bwrap ')).toBe(true)
    expect(script).toContain(`'--bind' '/srv/app' '/srv/app'`)
    expect(script).toContain(`'--' 'sh' '-c' 'rm /etc/x'`)
    expect(result.sandbox).toEqual({ mode: 'workspace-write', denied: true })
  })

  it('远端没有 bwrap 时命令不启动（fail closed）', async () => {
    sandboxMock.remoteSandboxAvailability.mockResolvedValue({
      available: false,
      reason: 'bwrap: command not found'
    })
    const backend = createRemoteBackend('h1', '/srv/app')
    const result = await backend.exec('ls', {
      sandbox: { mode: 'workspace-write', workspaceRoot: '/srv/app' }
    })
    expect(execMock.exec).not.toHaveBeenCalled()
    expect(result.reason).toBe('error')
    expect(result.error).toContain('bwrap')
  })
})