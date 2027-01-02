import { expect, it } from 'vitest'
import {
  isServerMediaPath,
  markdownBaseDirOf,
  parseWorkspaceImageSrc,
  rehypeWorkspaceImages,
  resolveMarkdownImagePath,
  workspaceImageSrc
} from './markdown-image-source'

it('markdown 文件路径取所在目录（统一按 / 处理）', () => {
  expect(markdownBaseDirOf('docs/guide/README.md')).toBe('docs/guide')
  expect(markdownBaseDirOf('README.md')).toBe('')
  expect(markdownBaseDirOf('docs\\nested\\README.md')).toBe('docs/nested')
})

it('相对图片按 markdown 所在目录解析成工作区相对路径', () => {
  expect(resolveMarkdownImagePath('docs', './images/a.png')).toBe('docs/images/a.png')
  expect(resolveMarkdownImagePath('docs/guide', '../assets/b.png')).toBe('docs/assets/b.png')
  expect(resolveMarkdownImagePath('', 'images/logo.png')).toBe('images/logo.png')
  // 以 / 开头按工作区根解析（与 HTML 预览同一口径）
  expect(resolveMarkdownImagePath('docs', '/images/logo.png')).toBe('images/logo.png')
  // 不能越出工作区根
  expect(resolveMarkdownImagePath('docs', '../../etc/passwd')).toBe('etc/passwd')
  // 文件名带空格 / 编码 / 查询串
  expect(resolveMarkdownImagePath('docs', './a%20b.png?raw=1#top')).toBe('docs/a b.png')
})

it('外链、data、blob、服务端媒体路径不按工作区文件解析', () => {
  expect(resolveMarkdownImagePath('', 'https://example.com/a.png')).toBeNull()
  expect(resolveMarkdownImagePath('', '//cdn.example.com/a.png')).toBeNull()
  expect(resolveMarkdownImagePath('', 'data:image/png;base64,AAAA')).toBeNull()
  expect(resolveMarkdownImagePath('', 'blob:https://localhost/abc')).toBeNull()
  expect(resolveMarkdownImagePath('', '#anchor')).toBeNull()
  expect(resolveMarkdownImagePath('', '/api/uploads/a.png')).toBeNull()
  expect(resolveMarkdownImagePath('', '/api/screenshots/a.png')).toBeNull()
  expect(resolveMarkdownImagePath('', '/api/workspaces/ws/media?path=a.png')).toBeNull()
})

it('服务端媒体路径判定', () => {
  expect(isServerMediaPath('/api/uploads/a.png')).toBe(true)
  expect(isServerMediaPath('/api/chat-images/abc.png')).toBe(true)
  expect(isServerMediaPath('/api/workspaces/ws/media?path=a.png')).toBe(true)
  expect(isServerMediaPath('/api/workspaces/ws/files')).toBe(false)
  expect(isServerMediaPath('/api/workspaces/ws/media/other')).toBe(false)
})

it('工作区图片中间协议可往返编解码', () => {
  for (const path of ['docs/images/a.png', 'docs/a b.png', '图 片/a#1?.png', '100%.png']) {
    expect(parseWorkspaceImageSrc(workspaceImageSrc(path))).toBe(path)
  }
  expect(parseWorkspaceImageSrc('https://example.com/a.png')).toBeNull()
  expect(parseWorkspaceImageSrc('fizz-workspace:')).toBeNull()
  expect(parseWorkspaceImageSrc('fizz-workspace:%E0%A4%A')).toBeNull()
})

it('rehype 插件在 harden 之前把相对图片改写成中间协议', () => {
  const tree = {
    type: 'root',
    children: [
      {
        type: 'element',
        tagName: 'p',
        properties: {},
        children: [
          { type: 'element', tagName: 'img', properties: { src: 'images/a.png', alt: 'a' }, children: [] },
          { type: 'element', tagName: 'img', properties: { src: './b.png' }, children: [] },
          { type: 'element', tagName: 'img', properties: { src: '../c.png' }, children: [] },
          { type: 'element', tagName: 'img', properties: { src: '/root.png' }, children: [] },
          { type: 'element', tagName: 'img', properties: { src: 'https://example.com/x.png' }, children: [] },
          { type: 'element', tagName: 'img', properties: { src: 'data:image/png;base64,AAAA' }, children: [] },
          { type: 'element', tagName: 'img', properties: { src: '/api/workspaces/ws/media?path=a.png' }, children: [] }
        ]
      }
    ]
  }
  rehypeWorkspaceImages('docs/guide')()(tree)
  const srcs = tree.children[0].children.map((node) => String(node.properties.src))
  expect(srcs).toEqual([
    workspaceImageSrc('docs/guide/images/a.png'),
    workspaceImageSrc('docs/guide/b.png'),
    workspaceImageSrc('docs/c.png'),
    workspaceImageSrc('root.png'),
    'https://example.com/x.png',
    'data:image/png;base64,AAAA',
    '/api/workspaces/ws/media?path=a.png'
  ])
})
