/**
 * 这条测试防的是文件管理器 HTML 预览的「相对资源解析」回归：
 *
 * `FileHtmlPreview` 认的是工作区相对路径（会去掉开头 `/`），而文件管理器拿到的是
 * 绝对路径。这里传假的同目录文件名 + 把解析结果拼回绝对目录，拼错就会在预览里
 * 得到一张裂图（而且不报错）。
 */
import { describe, expect, it } from 'vitest'
import type { FmEntry } from '@fizz/contracts/agent-api'
import { htmlPreviewTargetFor } from './fm-html-preview'

function entry(path: string, name = path.slice(path.lastIndexOf('/') + 1)): FmEntry {
  return { name, path, isDir: false, isLink: false, size: 0, mtime: 0, hidden: false }
}

describe('htmlPreviewTargetFor', () => {
  it('POSIX 绝对路径按所在目录拼相对资源', async () => {
    const target = htmlPreviewTargetFor(entry('/home/u/site/index.html'), async (p) => p)
    expect(target.path).toBe('index.html')
    await expect(target.source.mediaUrl('assets/a.png')).resolves.toBe(
      '/home/u/site/assets/a.png'
    )
  })

  it('Windows 反斜杠换成 `/` 再拼', async () => {
    const target = htmlPreviewTargetFor(
      entry('C:\\work\\site\\index.html', 'index.html'),
      async (p) => p
    )
    await expect(target.source.mediaUrl('assets/a.png')).resolves.toBe(
      'C:/work/site/assets/a.png'
    )
  })
})
