/**
 * 项目规则读取（内置插件 `context-injection` 的私有模块）的行为。
 *
 * 防的回归（这段逻辑刚从 `@fizz/agent` 搬进插件，搬完必须还剩同样的语义）：
 * 1. 根文档 = 全局 + 项目两份合并，`@相对路径` 导入会展开；
 * 2. 工作区**外**的导入只留一句跳过说明，不能把宿主任意文件吸进提示词；
 * 3. 子目录规则从目标目录向上收集，同一份只注入一次，根文档不重复；
 * 4. 过长按 `##` 章节边界截断（不能把一条规则切成半句话）。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildProjectDocSection,
  readNestedProjectDocs,
  readProjectDoc
} from './project-doc'

let base = ''
let projectDir = ''
let configDir = ''

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'fizz-doc-'))
  projectDir = join(base, 'project')
  configDir = join(base, 'config')
  await mkdir(projectDir, { recursive: true })
  await mkdir(configDir, { recursive: true })
  process.env.FIZZ_CONFIG_DIR = configDir
})

afterEach(async () => {
  delete process.env.FIZZ_CONFIG_DIR
  await rm(base, { recursive: true, force: true })
})

describe('readProjectDoc', () => {
  it('合并全局与项目两份，并展开 @导入', async () => {
    await writeFile(join(configDir, 'AGENTS.md'), '- 全局规则', 'utf8')
    await mkdir(join(projectDir, 'docs'), { recursive: true })
    await writeFile(join(projectDir, 'docs', 'extra.md'), '- 导入来的规则', 'utf8')
    await writeFile(join(projectDir, 'AGENTS.md'), '# 项目\n\n@docs/extra.md', 'utf8')

    const doc = await readProjectDoc(projectDir, 'zh')

    expect(doc?.sources.map((s) => s.label)).toEqual(['全局规则', '项目规则'])
    expect(doc?.text).toContain('全局规则')
    expect(doc?.text).toContain('导入来的规则')
    expect(doc?.truncated).toBe(false)
  })

  it('工作区外的导入只留跳过说明', async () => {
    await writeFile(join(base, 'secret.md'), 'SECRET', 'utf8')
    await writeFile(join(projectDir, 'AGENTS.md'), '@../secret.md', 'utf8')

    const doc = await readProjectDoc(projectDir, 'zh')

    expect(doc?.text).toContain('已跳过工作区外的导入')
    expect(doc?.text).not.toContain('SECRET')
  })

  it('一份规则都没有时返回 null', async () => {
    expect(await readProjectDoc(projectDir, 'zh')).toBeNull()
  })

  it('过长按章节边界截断，并告诉模型去哪读全文', async () => {
    const body = Array.from({ length: 400 }, (_, i) => `## 小节 ${i}\n\n${'x'.repeat(80)}`)
    await writeFile(join(projectDir, 'AGENTS.md'), body.join('\n'), 'utf8')

    const doc = await readProjectDoc(projectDir, 'zh')

    expect(doc?.truncated).toBe(true)
    expect(doc?.section).toBeTruthy()
    const section = buildProjectDocSection(doc!, 'zh')
    expect(section).toContain('<project-doc>')
    expect(section).toContain('先用 read 读')
  })

  it('英文界面下段落文案是英文', async () => {
    await writeFile(join(projectDir, 'AGENTS.md'), '- rule', 'utf8')

    const doc = await readProjectDoc(projectDir, 'en')
    const section = buildProjectDocSection(doc!, 'en')

    expect(section).toContain('Project constraint document')
    expect(section).not.toContain('项目约束文档')
  })
})

describe('readNestedProjectDocs', () => {
  it('向上收集子目录规则，同一份只注入一次', async () => {
    await mkdir(join(projectDir, 'src'), { recursive: true })
    await writeFile(join(projectDir, 'src', 'AGENTS.md'), 'SRC 规则', 'utf8')
    const loaded = new Set<string>()

    const first = await readNestedProjectDocs(
      projectDir,
      join(projectDir, 'src', 'a.ts'),
      loaded,
      false,
      'zh'
    )
    expect(first).toContain('SRC 规则')
    expect(first).toContain('path="src/AGENTS.md"')

    const second = await readNestedProjectDocs(
      projectDir,
      join(projectDir, 'src', 'b.ts'),
      loaded,
      false,
      'zh'
    )
    expect(second).toBeNull()
  })

  it('根目录文档已整段注入，不再按子目录追加', async () => {
    await writeFile(join(projectDir, 'AGENTS.md'), 'ROOT 规则', 'utf8')

    const extra = await readNestedProjectDocs(
      projectDir,
      join(projectDir, 'a.ts'),
      new Set<string>(),
      false,
      'zh'
    )
    expect(extra).toBeNull()
  })

  it('正在读规则文档本身时不追加', async () => {
    await mkdir(join(projectDir, 'src'), { recursive: true })
    const docPath = join(projectDir, 'src', 'AGENTS.md')
    await writeFile(docPath, 'SRC 规则', 'utf8')

    const extra = await readNestedProjectDocs(
      projectDir,
      docPath,
      new Set<string>(),
      false,
      'zh'
    )
    expect(extra).toBeNull()
  })
})
