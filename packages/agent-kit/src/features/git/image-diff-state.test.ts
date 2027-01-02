/** 防回归：图片含 SVG/GIF/ICO 都走可视 diff；刷新不变时保留对象，不把图片摘要相同当成图片相同。 */
import { describe, expect, it } from 'vitest'
import type { GitImageDiff } from '@fizz/workspace/git'
import { isImageDiffPath, sameImageDiff } from './image-diff-state'

describe('image diff state', () => {
  it.each(['a.PNG', 'a.jpeg', 'a.svg', 'a.gif', 'a.webp', 'a.ico', 'a.avif', 'a.apng', 'a.tiff'])('recognizes %s', path => {
    expect(isImageDiffPath(path)).toBe(true)
  })
  it('text and executable files stay out', () => {
    expect(isImageDiffPath('a.png.ts')).toBe(false)
    expect(isImageDiffPath('image.exe')).toBe(false)
  })
  it('changed bytes / errors force refresh even for equal-sized files', () => {
    const data: GitImageDiff = { before: { path: 'a.png', revision: 'INDEX', state: 'missing' }, after: { path: 'a.png', revision: 'WORKTREE', state: 'ready', dataUrl: 'a', size: 1 } }
    expect(sameImageDiff(undefined, data)).toBe(false)
    expect(sameImageDiff(data, structuredClone(data))).toBe(true)
    expect(sameImageDiff(data, { ...data, after: { ...data.after, dataUrl: 'b' } })).toBe(false)
    expect(sameImageDiff(data, { ...data, after: { ...data.after, state: 'error', error: 'read failed' } })).toBe(false)
  })
})
