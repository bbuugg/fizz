/**
 * 防回归：Markdown 目录锚点必须保留中文、同名标题去重（否则跳转永远落到第一个），
 * 空白 / 纯标点标题也要有合法 id，不能生成空锚点。
 */
import { describe, expect, it } from 'vitest'
import { assignTocIds, tocSlug } from './markdown-toc'

describe('markdown 目录锚点', () => {
  it('中文保留，空白与标点折叠为连字符', () => {
    expect(tocSlug('一、 安装 & 使用')).toBe('一-安装-使用')
    expect(tocSlug('Hello World')).toBe('hello-world')
  })

  it('同名标题追加序号，实例前缀避免多预览撞 id', () => {
    expect(assignTocIds(['Intro', 'Intro', '正文'], 'md-toc-r0')).toEqual([
      'md-toc-r0-intro',
      'md-toc-r0-intro-1',
      'md-toc-r0-正文'
    ])
  })

  it('空标题或纯标点回退为 section', () => {
    expect(tocSlug('   ')).toBe('section')
    expect(tocSlug('!!!')).toBe('section')
  })
})
