/**
 * Markdown 目录锚点纯函数：给预览里的标题生成稳定 id（中文保留，标点折叠成 `-`），
 * 同名标题追加 `-1` / `-2` 去重，前缀由组件实例提供，避免多处预览同时挂载时撞 id。
 */
export interface MarkdownTocItem {
  id: string
  text: string
  /** 1 = h1 … 6 = h6 */
  level: number
}

export function tocSlug(text: string): string {
  const slug = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'section'
}

export function assignTocIds(texts: readonly string[], prefix: string): string[] {
  const used = new Map<string, number>()
  return texts.map((text) => {
    const base = `${prefix}-${tocSlug(text)}`
    const count = used.get(base) ?? 0
    used.set(base, count + 1)
    return count === 0 ? base : `${base}-${count}`
  })
}
