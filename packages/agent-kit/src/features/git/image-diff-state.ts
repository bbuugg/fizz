/** 图片 diff 的格式与刷新判据；不把 @fizz/workspace/git 的运行时代码引进浏览器。 */
import type { GitImageDiff, GitImageSide } from '@fizz/workspace/git'

export function isImageDiffPath(path: string): boolean {
  return /\.(?:png|jpe?g|gif|webp|svg|ico|bmp|avif|apng|tiff?)$/i.test(path)
}
export function sameImageDiff(a: GitImageDiff | undefined, b: GitImageDiff): boolean {
  const same = (x: GitImageSide, y: GitImageSide) => x.path === y.path && x.revision === y.revision &&
    x.state === y.state && x.dataUrl === y.dataUrl && x.error === y.error && x.size === y.size && x.mime === y.mime
  return !!a && same(a.before, b.before) && same(a.after, b.after)
}
