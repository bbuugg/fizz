/**
 * 工作区文件搜索（输入区 `@` 点名）的单测。
 *
 * 防的回归：`@` 浮层里点不到本来存在的文件。四件事任一错都会造成这种「明明有却搜不到」——
 * - 匹配方式退化（区分大小写 / 只认完整文件名 / 不会跨字符）→ 敲一半就没了；
 * - 忽略规则没跟上文件树（`node_modules` 里几万个文件把结果条数占满）；
 * - 排序把深层的先给出来（用户总在找最近的那一个）；
 * - glob 的单层 / 多层、字符集合与分支匹配不能退化成字面量或绕过忽略 / 工作区边界；
 * - glob 的末段纯文本支持前缀补全，不能要求文件名输完才有候选；
 * - 清单被截断却不吭声（界面就永远不说「只有前 N 个」）。
 *
 * 用假 backend（内存树）而不是真 fs：这条逻辑只跟 `readDir` / `ignoreChecker` 打交道，
 * 起临时目录既慢又会在 Windows 上留垃圾。ripgrep 那一侧整个 mock 掉（`null` = 没装 rg），
 * 让测试稳定走「并发遍历」这条兜底路径 —— 绝不在单测里 spawn 真实进程。
 */
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceBackend, WorkspaceDirEntry } from '@fizz/workspace/workspace'
import { rankWorkspaceFiles, searchWorkspaceFiles } from './workspace-file-search'

// ripgrep 那一侧整个 mock 掉（`null` = 没装 rg）：绝不在单测里 spawn 真实进程
vi.mock('@fizz/tools', () => ({
  ripgrepListFiles: vi.fn(async () => null)
}))

const ROOT = '/ws'

/** 目录相对路径（'' = 根）→ 条目 */
type Tree = Record<string, WorkspaceDirEntry[]>

const dir = (name: string): WorkspaceDirEntry => ({ name, type: 'dir' })
const file = (name: string): WorkspaceDirEntry => ({ name, type: 'file' })

/** 以内存树为底的后端：只实现搜索用到的那几个方法，其余按接口用不到处理 */
function fakeBackend(tree: Tree): WorkspaceBackend {
  const relOf = (abs: string): string => (abs === ROOT ? '' : abs.slice(ROOT.length + 1))
  return {
    kind: 'local',
    root: ROOT,
    resolve: (p: string) => (p ? `${ROOT}/${p}` : ROOT),
    rel: relOf,
    join: (...parts: string[]) => parts.join('/'),
    dirname: (p: string) => p.split('/').slice(0, -1).join('/'),
    basename: (p: string) => p.split('/').pop() ?? p,
    stat: async () => null,
    readDir: async (abs: string) => {
      const entries = tree[relOf(abs)]
      if (!entries) throw new Error(`ENOENT: ${abs}`)
      return entries
    },
    readFile: async () => Buffer.alloc(0),
    writeFile: async () => {},
    mkdirp: async () => {},
    remove: async () => {},
    rename: async () => {},
    // 与真实忽略规则同款的一条：依赖目录整棵跳过、命中 .gitignore 的单文件也跳过
    ignoreChecker: async () => (rel: string, isDir: boolean) => {
      if (isDir && rel.split('/').includes('node_modules')) return true
      return rel === 'dist/bundle.js'
    },
    search: async () => [],
    find: async () => [],
    exec: async () => ({
      stdout: '',
      stderr: '',
      exitCode: 0,
      reason: 'exit' as const,
      truncated: false
    })
  } as WorkspaceBackend
}

const TREE: Tree = {
  '': [dir('src'), dir('node_modules'), dir('dist'), file('README.md')],
  src: [dir('api'), file('EventRegistration.php'), file('Event.php')],
  'src/api': [file('Tag.php'), file('index.js')],
  node_modules: [file('EventRegistration.js'), file('lodash.js')],
  dist: [file('bundle.js')]
}

describe('searchWorkspaceFiles glob', () => {
  const tree: Tree = {
    '': [dir('app'), dir('nested'), dir('node_modules'), file('index.php')],
    app: [file('index.php'), dir('home'), dir('admin'), dir('.hidden')],
    'app/home': [file('index.php'), file('index.thp'), dir('deep')],
    'app/home/deep': [file('index.php')],
    'app/admin': [file('index.php'), file('index.js')],
    'app/.hidden': [file('index.php')],
    nested: [dir('app')],
    'nested/app': [dir('home')],
    'nested/app/home': [file('index.php')],
    node_modules: [file('index.php')]
  }
  const paths = async (query: string) =>
    (await searchWorkspaceFiles(fakeBackend(tree), query, { kind: 'file' })).entries.map(hit => hit.path)

  it('星号只匹配一层，含斜杠的模式锚定工作区根', async () => {
    expect(await paths('APP/*/INDEX.PHP')).toEqual([
      'app/home/index.php', 'app/admin/index.php', 'app/.hidden/index.php'
    ])
  })

  it('末段文件名未输完时仍返回候选，不跨过单星号限定的层级', async () => {
    const backend = fakeBackend({
      '': [dir('apps')],
      apps: [dir('web'), dir('server'), file('index.ts')],
      'apps/web': [file('index.html'), file('other.ts'), dir('deep')],
      'apps/server': [file('index.ts')],
      'apps/web/deep': [file('index.ts')]
    })
    const result = await searchWorkspaceFiles(backend, 'apps/*/inde')
    expect(result.entries.map(hit => hit.path)).toEqual([
      'apps/web/index.html', 'apps/server/index.ts'
    ])
  })

  it('glob 后的目录名也支持前缀补全和目录筛选', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(tree), 'app/*/de', { kind: 'dir' })
    expect(result.entries).toEqual([{ path: 'app/home/deep', name: 'deep', kind: 'dir' }])
  })

  it('显式写出的问号仍只匹配一个字符，不隐式拓宽模式', async () => {
    expect(await paths('app/home/index.?')).toEqual([])
  })

  it('双星号匹配零层和多层，兼容 Windows 路径分隔符', async () => {
    expect(await paths('app\\**\\index.php')).toEqual([
      'app/index.php', 'app/home/index.php', 'app/admin/index.php',
      'app/.hidden/index.php', 'app/home/deep/index.php'
    ])
  })

  it('不带斜杠的 glob 在任意目录匹配文件名，不破坏已有忽略规则', async () => {
    expect(await paths('*.php')).toEqual(await paths('**/*.php'))
    expect(await paths('*.php')).toContain('index.php')
    expect(await paths('*.php')).not.toContain('node_modules/index.php')
  })

  it('支持问号、字符集合与花括号分支', async () => {
    expect(await paths('app/{home,admin}/index.[pt]h?')).toEqual([
      'app/home/index.php', 'app/home/index.thp', 'app/admin/index.php'
    ])
    expect(await paths('app/home/index.[!p]hp')).toEqual(['app/home/index.thp'])
  })

  it('glob 同样支持目录筛选与分页提示', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(tree), 'app/*', { kind: 'dir', limit: 1 })
    expect(result.entries).toEqual([{ path: 'app/home', name: 'home', kind: 'dir' }])
    expect(result.truncated).toBe(true)
  })

  it('远端工作区复用相同的 glob 语义', async () => {
    const backend = fakeBackend(tree)
    const result = await searchWorkspaceFiles({ ...backend, kind: 'remote' }, 'app/*/index.php')
    expect(result.entries.map(hit => hit.path)).toEqual([
      'app/home/index.php', 'app/admin/index.php', 'app/.hidden/index.php'
    ])
  })

  it('模式不作为真实路径直查，不能绕过工作区边界', async () => {
    const backend = fakeBackend(tree)
    backend.stat = vi.fn(async () => ({ type: 'file' as const, size: 10 }))
    expect((await searchWorkspaceFiles(backend, 'app/*/missing.php')).entries).toEqual([])
    expect((await searchWorkspaceFiles(backend, '../**/*.php')).entries).toEqual([])
    expect(backend.stat).not.toHaveBeenCalled()
  })

  it('未闭合模式不抛异常，复杂分支超限时安全返回空结果', async () => {
    expect(await paths('app/[')).toEqual([])
    expect(await paths('app/{home,admin')).toEqual([])
    expect(await paths('app/{home,admin,a,b,c,d,e,f,g,h}{,0,1,2,3,4,5,6,7,8}/*.php')).toEqual([])
  })
})

describe('searchWorkspaceFiles', () => {
  it('类型筛选在分页前生效，精确路径也不能绕过筛选', async () => {
    const backend = fakeBackend(TREE)
    const files = await searchWorkspaceFiles(backend, '', { kind: 'file', limit: 1 })
    expect(files.entries.map(hit => hit.path)).toEqual(['README.md'])
    const dirs = await searchWorkspaceFiles(backend, 'src/api/Tag.php', { kind: 'dir' })
    expect(dirs.entries).toEqual([])
  })

  it.each(['./src/api/Tag.php', 'src\\api\\Tag.php', '/ws/src/api/Tag.php', 'src//api/./Tag.php'])('归一化 %s', async (query) => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), query)
    expect(result.entries[0]?.path).toBe('src/api/Tag.php')
  })

  it('Windows 工作区支持不同大小写的盘符与根路径', async () => {
    const backend = fakeBackend(TREE)
    const result = await searchWorkspaceFiles({ ...backend, root: 'D:\\Repo' }, 'd:\\repo\\src\\api\\Tag.php')
    expect(result.entries[0]?.path).toBe('src/api/Tag.php')
  })

  it('旧清单漏掉完整路径时直查并优先返回，不让相似文件挤掉新文件', async () => {
    const backend = fakeBackend(TREE)
    backend.stat = vi.fn(async () => ({ type: 'file' as const, size: 10 }))
    const result = await searchWorkspaceFiles(backend, './src/Event', { limit: 1 })
    expect(backend.stat).toHaveBeenCalledWith('/ws/src/Event')
    expect(result.entries.map(e => e.path)).toEqual(['src/Event'])
    expect(result.truncated).toBe(true)
  })

  it('不直查项目外或被忽略的路径', async () => {
    const backend = fakeBackend(TREE)
    backend.stat = vi.fn(async () => ({ type: 'file' as const, size: 10 }))
    for (const path of ['../x', '/ws2/a', 'src/../../a', 'C:\\other\\x', 'node_modules/a.ts', 'dist/bundle.js']) {
      expect((await searchWorkspaceFiles(backend, path)).entries).toEqual([])
    }
    expect(backend.stat).not.toHaveBeenCalled()
  })

  it('索引不完整与普通分页分开提示，零命中也有提示', () => {
    expect(rankWorkspaceFiles([], 'missing', 50, true)).toMatchObject({ indexTruncated: true, truncated: true })
  })

  it('文件名子串匹配、不区分大小写', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), 'eventreg')
    expect(result.entries.map((e) => e.path)).toEqual(['src/EventRegistration.php'])
  })

  it('子序列也能命中：敲 `evreg` 就能挑到 EventRegistration.php', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), 'evreg')
    expect(result.entries.map((e) => e.path)).toEqual(['src/EventRegistration.php'])
  })

  it('忽略 node_modules 与 .gitignore 命中项，不占结果名额', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), 'Event')
    expect(result.entries.map((e) => e.path)).toEqual([
      'src/Event.php',
      'src/EventRegistration.php'
    ])
  })

  it('前缀命中排在包含命中前面，同档按深浅', async () => {
    const tree: Tree = {
      '': [dir('deep'), file('config.js')],
      deep: [file('my-config.js'), dir('nested')],
      'deep/nested': [file('config.js')]
    }
    const result = await searchWorkspaceFiles(fakeBackend(tree), 'config')
    expect(result.entries.map((e) => e.path)).toEqual([
      'config.js',
      'deep/nested/config.js',
      'deep/my-config.js'
    ])
  })

  it('跳字多的排在跳字少的后面', async () => {
    const tree: Tree = {
      '': [dir('a')],
      a: [file('c-o-n-f-i-g.js'), file('config.js')]
    }
    const result = await searchWorkspaceFiles(fakeBackend(tree), 'config')
    expect(result.entries.map((e) => e.name)).toEqual(['config.js', 'c-o-n-f-i-g.js'])
  })

  it('查询为空时列最浅的一批（刚敲下 @ 也有东西可选，目录在前）', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), '')
    expect(result.entries[0]).toMatchObject({ path: 'src', kind: 'dir' })
  })

  it('文件夹也能搜到（@api 能点中 src/api 目录）', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), 'api')
    expect(result.entries).toEqual([{ path: 'src/api', name: 'api', kind: 'dir' }])
  })

  it('带 / 的查询按相对路径精确匹配（不给子序列留后门）', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), 'src/api/')
    expect(result.entries.map((e) => e.path)).toEqual(['src/api/Tag.php', 'src/api/index.js'])
  })

  it('补全目录后不混入其它路径下的同名目录内容', async () => {
    const tree: Tree = {
      '': [dir('src'), dir('lib')], src: [file('abc.ts')],
      lib: [dir('src')], 'lib/src': [file('a.ts')]
    }
    const result = await searchWorkspaceFiles(fakeBackend(tree), 'src/a')
    expect(result.entries.map(hit => hit.path)).toEqual(['src/abc.ts'])
  })

  it('带 / 的查询不会命中间隔字符的路径', async () => {
    const tree: Tree = {
      '': [dir('src')],
      src: [dir('application'), dir('api')],
      'src/application': [file('x.js')],
      'src/api': [file('y.js')]
    }
    const result = await searchWorkspaceFiles(fakeBackend(tree), 'src/api/')
    expect(result.entries.map((e) => e.path)).toEqual(['src/api/y.js'])
  })

  it('结果到上限时标记截断', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), '', { limit: 2 })
    expect(result.entries).toHaveLength(2)
    expect(result.truncated).toBe(true)
  })

  it('没有命中时不带 truncated（界面要说「没有匹配的文件」）', async () => {
    const result = await searchWorkspaceFiles(fakeBackend(TREE), 'zzzz-nothing')
    expect(result.entries).toEqual([])
    expect(result.truncated).toBeUndefined()
  })
})
