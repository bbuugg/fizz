/** 防止项目记忆串到远端、绕过开关、读入正文或沿用上一轮的旧索引。 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAppContext, PromptService, WorkspaceService } from '../../../../packages/plugin/src'
import plugin from './index'

let root: string
let index: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fizz-memory-'))
  await mkdir(join(root, '.fizz', 'memory'), { recursive: true })
  index = join(root, '.fizz', 'memory', 'MEMORY.md')
})
afterEach(() => rm(root, { recursive: true, force: true }))

function mount(config = {}, remote = false) {
  const ctx = createAppContext('memory-test')
  const prompt = new PromptService(ctx)
  ctx.set('prompt', prompt)
  ctx.set('workspace', new WorkspaceService(ctx, { path: root, name: 'test', remote }))
  // 内置插件使用独立的结构类型，模拟宿主加载模块时的类型边界。
  ctx.plugin(plugin as unknown as Parameters<typeof ctx.plugin>[0], { projectDoc: false, globalMemoryIndex: false, ...config })
  return { ctx, prompt }
}

describe('项目记忆索引', () => {
  it('独立于项目规则，每轮读取最新索引，不展开导入', async () => {
    const { ctx, prompt } = mount()
    try {
      expect(await prompt.render()).toBe('')
      await writeFile(join(root, '.fizz', 'memory', 'note.md'), '正文')
      await writeFile(index, '旧摘要\n@note.md')
      const first = await prompt.render()
      expect(first).toContain('旧摘要')
      expect(first).not.toContain('正文')
      await writeFile(index, '新摘要')
      expect(await prompt.render()).toContain('新摘要')
    } finally {
      await ctx.dispose()
    }
  })

  it.each([[true, false], [false, true]])('远端 %s 或关闭 %s 时跳过索引', async (remote, disabled) => {
    await writeFile(index, '本地摘要')
    const { ctx, prompt } = mount({ memoryIndex: !disabled, prompt: '用户约定' }, remote)
    try {
      expect(await prompt.render()).toBe('用户约定')
    } finally {
      await ctx.dispose()
    }
  })

  it('按字符限制索引，保留完整条目并提示截断', async () => {
    await writeFile(index, '📝摘要\n另一条记忆')
    const { ctx, prompt } = mount({ memoryMaxChars: 6 })
    try {
      const result = await prompt.render()
      expect(result).toContain('📝摘要')
      expect(result).not.toContain('另')
      expect(result).toContain('已截断')
    } finally {
      await ctx.dispose()
    }
  })

  it.skipIf(process.platform === 'win32')('不跟随索引符号链接', async () => {
    await writeFile(join(root, 'other.md'), '其他内容')
    await symlink(join(root, 'other.md'), index)
    const { ctx, prompt } = mount()
    try {
      expect(await prompt.render()).toBe('')
    } finally {
      await ctx.dispose()
    }
  })
})
