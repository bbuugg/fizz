/**
 * `@` 点名的纯逻辑单测。
 *
 * 钉住「哪个 `@` 该弹浮层」（邮箱不该弹、中文紧贴该弹）与路径取名字。
 * 正文里的点名只认链接形态（见 `composer-doc.test.ts`），不再从纯文本猜 `@路径`。
 */
import { describe, expect, it } from 'vitest'
import { mentionDirOf, mentionNameOf, mentionTokenAt } from './file-mentions'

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

describe('mentionNameOf / mentionDirOf', () => {
  it('取出文件名与所在目录；根目录下的文件目录是空串', () => {
    expect(mentionNameOf('crm-api/app/Event.php')).toBe('Event.php')
    expect(mentionDirOf('crm-api/app/Event.php')).toBe('crm-api/app')
    expect(mentionDirOf('README.md')).toBe('')
  })
})
