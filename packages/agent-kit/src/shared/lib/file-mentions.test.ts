/**
 * `@` 点名的纯逻辑单测。
 *
 * 钉住两件事，错了用户都会立刻看见：
 * - 「哪个 `@` 该弹浮层」（邮箱不该弹、中文紧贴该弹）；
 * - 「历史消息里哪段 `@串` 才算点名」（`@abc` / `@media` / `@张三` 都不算，
 *   `@Dockerfile` / `@gradlew` 算）。
 *
 * 新消息走链接形态（见 `composer-doc.test.ts`），这条正则只为老消息保留。
 */
import { describe, expect, it } from 'vitest'
import {
  mentionDirOf,
  mentionNameOf,
  mentionRuns,
  mentionTokenAt
} from './file-mentions'

describe('mentionTokenAt', () => {
  it('刚敲下 @ 就是空查询（要立刻能列文件）', () => {
    expect(mentionTokenAt('@', 1)).toEqual({ query: '', start: 0 })
  })

  it('行首、空白之后都能触发', () => {
    expect(mentionTokenAt('看一下 @Event', 10)).toEqual({ query: 'Event', start: 4 })
    expect(mentionTokenAt('第一行\n@src/', 9)).toEqual({ query: 'src/', start: 4 })
  })

  it('中文紧贴着 @ 也触发（中文习惯不敲空格）', () => {
    expect(mentionTokenAt('看下@Event', 8)).toEqual({ query: 'Event', start: 2 })
    expect(mentionTokenAt('看下@', 3)).toEqual({ query: '', start: 2 })
  })

  it('光标不在 @ 词里（后面还隔着空格）时不触发', () => {
    expect(mentionTokenAt('@file 后面再说', 10)).toBeNull()
    expect(mentionTokenAt('没有点名', 4)).toBeNull()
  })

  it('邮箱 / 标识符里的 @ 不触发', () => {
    expect(mentionTokenAt('foo@bar', 7)).toBeNull()
    expect(mentionTokenAt('a@b.com', 7)).toBeNull()
  })

  it('光标越界时按两端夹取，不抛错', () => {
    expect(mentionTokenAt('@a', 99)).toEqual({ query: 'a', start: 0 })
    expect(mentionTokenAt('@a', -3)).toBeNull()
  })
})

describe('mentionRuns', () => {
  it('只认「@ 前面是行首或空白」的段', () => {
    expect(mentionRuns('看 @src/a.ts 这个').map((run) => run.path)).toEqual(['src/a.ts'])
    expect(mentionRuns('看下@src/a.ts 这个').map((run) => run.path)).toEqual(['src/a.ts'])
    expect(mentionRuns('foo@bar.com 不是点名')).toEqual([])
  })

  it('不像文件路径的 @串 不认（at-rule / 装饰器 / 随手打的词 / 邮箱）', () => {
    expect(mentionRuns('@media (min-width: 640px) 里')).toEqual([])
    expect(mentionRuns('@import "a.css"')).toEqual([])
    expect(mentionRuns('@apply text-sm')).toEqual([])
    expect(mentionRuns('@Component({ selector: 1 })')).toEqual([])
    expect(mentionRuns('foo@bar.com 不是点名')).toEqual([])
    // 「@ 后面跟任何内容」不该都变成文件引用：没有目录、没有扩展名、又不大写开头的不认
    expect(mentionRuns('叫 @abc 看一下')).toEqual([])
    expect(mentionRuns('请 @张三 确认')).toEqual([])
    // 带目录或扩展名的照常认
    expect(mentionRuns('@src/a.ts 和 @README.md 都算').map((run) => run.path)).toEqual([
      'src/a.ts',
      'README.md'
    ])
  })

  it('没有扩展名、也没有目录的文件名照样认（Dockerfile / Makefile / gradlew）', () => {
    expect(mentionRuns('看 @Dockerfile 这个').map((run) => run.path)).toEqual(['Dockerfile'])
    expect(mentionRuns('改 @Makefile 和 @LICENSE').map((run) => run.path)).toEqual([
      'Makefile',
      'LICENSE'
    ])
    // 小写但属于工程固定文件名：照样认
    expect(mentionRuns('跑 @gradlew 构建').map((run) => run.path)).toEqual(['gradlew'])
  })

  it('中段与文末都算；要求尾随空白时只认中段', () => {
    const text = '先 @a.ts 再 @b.ts'
    expect(mentionRuns(text).map((run) => run.path)).toEqual(['a.ts', 'b.ts'])
    expect(
      mentionRuns(text, { requireTrailingSpace: true }).map((run) => run.path)
    ).toEqual(['a.ts'])
  })

  it('带引号的路径去掉引号，source 保留原文', () => {
    const [run] = mentionRuns('看 @"docs/My File.md" 好')
    expect(run?.path).toBe('docs/My File.md')
    expect(run?.source).toBe('@"docs/My File.md"')
  })

  it('位置能对上原文切片', () => {
    const text = '看 @src/a.ts 好'
    const [run] = mentionRuns(text)
    expect(text.slice(run!.start, run!.end)).toBe(run!.source)
  })
})

describe('mentionNameOf / mentionDirOf', () => {
  it('取出文件名与所在目录；根目录下的文件目录是空串', () => {
    expect(mentionNameOf('crm-api/app/Event.php')).toBe('Event.php')
    expect(mentionDirOf('crm-api/app/Event.php')).toBe('crm-api/app')
    expect(mentionDirOf('README.md')).toBe('')
  })
})
