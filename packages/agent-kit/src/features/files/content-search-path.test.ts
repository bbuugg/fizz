/**
 * `normalizeSearchPath` 的用例。
 *
 * 防的回归：搜索范围输入框接受的是**人写的路径**，而服务端只认 POSIX 相对路径 ——
 * 尾斜杠 / Windows 反斜杠 / `./` 前缀漏归一，搜索会莫名其妙落到根目录或直接 403。
 */
import { describe, expect, it } from 'vitest'
import { normalizeSearchPath } from './content-search-path'

describe('normalizeSearchPath', () => {
  it('原样保留普通相对路径', () => {
    expect(normalizeSearchPath('src/components')).toBe('src/components')
  })

  it('去掉首尾空白与斜杠', () => {
    expect(normalizeSearchPath('  /src/  ')).toBe('src')
    expect(normalizeSearchPath('/')).toBe('')
  })

  it('反斜杠统一成 /', () => {
    expect(normalizeSearchPath('src\\components\\app.ts')).toBe('src/components/app.ts')
  })

  it('去掉 ./ 前缀', () => {
    expect(normalizeSearchPath('./src')).toBe('src')
    expect(normalizeSearchPath('././src/')).toBe('src')
  })

  it('空串 = 整个工作区', () => {
    expect(normalizeSearchPath('')).toBe('')
    expect(normalizeSearchPath('   ')).toBe('')
  })
})
