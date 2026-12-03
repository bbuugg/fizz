// 防的回归：
// 1. 后缀表与 Shiki 语言 id 对不上（`shell` / `makefile` 这类认不出来 → 整块 diff 不上色，
//    或者更糟：把 `tsx` 当成 `typescript` 丢掉 JSX 语法）；
// 2. 合并 token 与行内高亮时按 token 边界切字，但切丢了字符（渲染出来少几个字比不上色严重得多）；
// 3. Shiki 把行尾空白丢掉后，token 拼起来短于原文 —— 余下部分必须原样补回去。
import { describe, expect, it } from 'vitest'
import { mergeTokenSegments, shikiLanguageOf } from './diff-segments'
import type { DiffToken } from './diff'

describe('shikiLanguageOf', () => {
  it('JSX / TSX / Vue 用各自更精确的语法，而不是编辑器里的通用 id', () => {
    expect(shikiLanguageOf('apps/web/src/App.tsx')).toBe('tsx')
    expect(shikiLanguageOf('Button.jsx')).toBe('jsx')
    expect(shikiLanguageOf('Panel.vue')).toBe('vue')
  })

  it('Monaco 与 Shiki 命名不一致的两个要转换', () => {
    expect(shikiLanguageOf('scripts/build.sh')).toBe('shellscript')
    expect(shikiLanguageOf('Makefile')).toBe('make')
  })

  it('其余 id 直接通用', () => {
    expect(shikiLanguageOf('src/index.ts')).toBe('typescript')
    expect(shikiLanguageOf('README.md')).toBe('markdown')
    expect(shikiLanguageOf('Dockerfile')).toBe('dockerfile')
  })

  it('认不出后缀返回 null（不上色，但正文照常显示）', () => {
    expect(shikiLanguageOf('NOTES')).toBeNull()
    expect(shikiLanguageOf('data.bin')).toBeNull()
  })
})

/** 片段拼起来必须一个字符不差，顺便把着色 / 底色也带上方便断言 */
function join(segments: ReturnType<typeof mergeTokenSegments>): string {
  return segments.map((segment) => segment.text).join('')
}

describe('mergeTokenSegments', () => {
  it('没有 tokens 时整行就是一段纯文本（消息流工具卡走这条路）', () => {
    expect(mergeTokenSegments({ text: '- old line' })).toEqual([{ text: '- old line' }])
  })

  it('token 与行内改动交叉切分，不丢字且底色只落在改动区间', () => {
    const tokens: DiffToken[] = [
      { text: 'const ', color: '#c586c0' },
      { text: 'foo', color: '#9cdcfe' },
      { text: ' = 1', color: '#d4d4d4' }
    ]
    const text = 'const foo = 1'
    const segments = mergeTokenSegments({ text, tokens, highlights: [[6, 9]] })

    expect(join(segments)).toBe(text)
    expect(segments.filter((segment) => segment.emphasis)).toEqual([
      { text: 'foo', color: '#9cdcfe', emphasis: true }
    ])
    // 着色没有因为加底色而丢
    expect(segments.find((segment) => segment.text === 'const ')?.color).toBe('#c586c0')
  })

  it('改动区间跨 token 边界时每个 token 各自切一段，文字仍然完整', () => {
    const tokens: DiffToken[] = [{ text: 'ab', color: '#1' }, { text: 'cd', color: '#2' }]
    const segments = mergeTokenSegments({ text: 'abcd', tokens, highlights: [[1, 3]] })

    expect(join(segments)).toBe('abcd')
    expect(segments).toEqual([
      { text: 'a', color: '#1' },
      { text: 'b', color: '#1', emphasis: true },
      { text: 'c', color: '#2', emphasis: true },
      { text: 'd', color: '#2' }
    ])
  })

  it('token 拼接短于原文（Shiki 丢掉行尾空白）：余下部分按纯文本补上', () => {
    const tokens: DiffToken[] = [{ text: 'let x =', color: '#1' }]
    const segments = mergeTokenSegments({ text: 'let x =   ', tokens })

    expect(join(segments)).toBe('let x =   ')
    expect(segments.at(-1)).toEqual({ text: '   ' })
  })

  it('越界或反向的改动区间直接忽略，不产生空片段', () => {
    const segments = mergeTokenSegments({
      text: 'abc',
      tokens: [{ text: 'abc', color: '#1' }],
      highlights: [
        [5, 9],
        [2, 2]
      ]
    })

    expect(join(segments)).toBe('abc')
    expect(segments.every((segment) => segment.text.length > 0)).toBe(true)
    expect(segments.some((segment) => segment.emphasis)).toBe(false)
  })
})
