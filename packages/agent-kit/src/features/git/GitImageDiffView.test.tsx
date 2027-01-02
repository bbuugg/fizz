/** 防回归：图片 diff 显示两侧与单侧缺失/失败，SVG 只作为图片；图片分流不跑文本 diff 的空态。静态渲染不代替实机验证。 */
import { useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { GitImageDiff } from '@fizz/workspace/git'
import { GitImageDiffView, type GitImageDiffSource } from './GitImageDiffView'
import { FileDiffView } from './FileDiffView'

vi.mock('react', async original => {
  const react = await original<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState) }
})
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))
vi.mock('@fizz/ui/image-viewer', () => ({ ImageViewer: () => null }))

const source = { api: { gitWorkbench: vi.fn() }, workspaceId: 'ws' } as unknown as GitImageDiffSource
const data: GitImageDiff = {
  before: { path: 'old.svg', revision: 'HEAD', state: 'ready', size: 120, mime: 'image/svg+xml', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
  after: { path: 'new.svg', revision: 'INDEX', state: 'missing' }
}
function loaded(image: GitImageDiff) {
  vi.mocked(useState).mockImplementationOnce(() => [image, vi.fn()])
}
describe('GitImageDiffView', () => {
  it('展示修改前后、重命名路径、透明底和新增/删除提示；SVG 不执行文档', () => {
    loaded(data)
    const html = renderToStaticMarkup(<GitImageDiffView path="new.svg" source={source} />)
    expect(html).toContain('old.svg')
    expect(html).toContain('new.svg')
    expect(html).toContain('修改前')
    expect(html).toContain('修改后')
    expect(html).toContain('此版本没有图片')
    expect(html).toContain('<img')
    expect(html).toContain('data:image/svg+xml;base64,')
    expect(html).toContain('repeating-conic-gradient')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('<object')
    expect(html).not.toContain('<svg><')
  })
  it('分别报告过大和读取错误，不显示虚假的二进制空 diff', () => {
    loaded({ before: { ...data.before, state: 'too-large', dataUrl: undefined }, after: { ...data.after, state: 'error', error: 'network disconnected' } })
    const html = renderToStaticMarkup(<GitImageDiffView path="new.svg" source={source} />)
    expect(html).toContain('8 MB')
    expect(html).toContain('network disconnected')
    expect(html).toContain('role="alert"')
    expect(html).not.toContain('没有可展示的文本差异')
  })
  it('FileDiffView 从真实后缀分流，缺少数据来源的文本工具卡不错误请求图片', () => {
    loaded(data)
    const html = renderToStaticMarkup(<FileDiffView path="new.svg（已暂存）" highlightPath="new.svg" hunks={[]} imageSource={source} />)
    expect(html).toContain('原始尺寸')
    expect(html).not.toContain('没有可展示的文本差异')
    const text = renderToStaticMarkup(<FileDiffView path="new.svg" hunks={[]} />)
    expect(text).toContain('没有可展示的文本差异')
  })
})
