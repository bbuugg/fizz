/**
 * 这条测试防的是文件管理器 HTML 预览的「相对资源解析」回归：
 *
 * 绝对路径必须保留目录层级，不能用假文件名当基准，否则 `../` 在解析时会被吞掉。
 */
import { describe, expect, it } from 'vitest'
import type { FmEntry } from '@fizz/contracts/agent-api'
import { htmlPreviewTargetFor } from './fm-html-preview'
import { resolveAssetPath } from '@fizz/agent-kit/features/files/html-preview-assets'

function entry(path: string, name = path.slice(path.lastIndexOf('/') + 1)): FmEntry {
  return { name, path, isDir: false, isLink: false, size: 0, mtime: 0, hidden: false }
}

describe('htmlPreviewTargetFor', () => {
  it('POSIX 绝对路径按所在目录拼相对资源', async () => {
    const target = htmlPreviewTargetFor(entry('/home/u/site/index.html'), async (p) => p)
    expect(target.path).toBe('/home/u/site/index.html')
    await expect(target.source.mediaUrl('home/u/site/assets/a.png')).resolves.toBe(
      '/home/u/site/assets/a.png'
    )
  })

  it('Windows 反斜杠换成 `/` 再拼', async () => {
    const target = htmlPreviewTargetFor(
      entry('C:\\work\\site\\index.html', 'index.html'),
      async (p) => p
    )
    await expect(target.source.mediaUrl('work/site/assets/a.png')).resolves.toBe(
      'C:/work/site/assets/a.png'
    )
  })

  it.each([
    ['/site/pages/report.html', '../style.css', '/site/style.css'],
    ['C:\\site\\pages\\report.html', '../style.css', 'C:/site/style.css'],
    ['C:\\site\\pages\\report.html', '/assets/a.png', 'C:/assets/a.png'],
    ['C:\\site\\pages\\report.html', '../../../../style.css', 'C:/style.css'],
    ['//server/share/pages/report.html', '../style.css', '//server/share/style.css'],
    ['//server/share/pages/report.html', '/assets/a.png', '//server/share/assets/a.png'],
    ['/site/pages/report.html', '/assets/a.png', '/assets/a.png']
  ])('保留真实目录层级：%s 引用 %s', async (path, ref, expected) => {
    const target = htmlPreviewTargetFor(entry(path), async (p) => p)
    const base = target.path.slice(0, target.path.lastIndexOf('/'))
    const resolved = resolveAssetPath(base, ref)!
    await expect(target.source.mediaUrl(resolved)).resolves.toBe(expected)
  })
})
