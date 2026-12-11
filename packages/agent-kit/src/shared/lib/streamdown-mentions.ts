/**
 * rehype 插件：把正文里的**点名链接**（`[Tag.php](./src/api/Tag.php)`）与历史消息里的
 * `@相对路径` 变成可点的文件 chip。
 *
 * 单独成文件（不放在 `streamdown.ts` 里）：那份要引 Streamdown / 代码高亮 / 主题那一大串
 * 浏览器侧依赖，而这里**只做 hast 变换** —— 拆开之后能在 node 环境直接单测（见同名
 * `.test.ts`），插件的行为（认哪段、跳过哪些子树、切完能否还原原文）才有东西钉住。
 *
 * 为什么在 rehype 阶段改、而不是先改 markdown 文本：切的是**文本节点**，代码块里的
 * `@foo@bar` 天然不受影响，也不会把 `@scope/pkg` 之类的正文写坏。
 *
 * ⚠️ 文本形态（`@相对路径`）是**历史消息的兼容分支**：它只能靠正则猜「哪段像文件」，
 * 误判是设计使然（用户报过「@ 后面跟任何内容都被解析成文件引用」）。输入框现在写出去的
 * 是链接形态（见 `composer-doc.ts`），新消息一律走 `mentionChipOfLink` 的精确判据。
 *
 * 注入的是自定义标签 `mention-chip`：`components` 里同名的渲染器负责画成 chip，
 * `path` / `source` 原样传成同名 props。子节点保留可读的点名文本，所以选中复制拿到的
 * 仍是 `@相对路径`，不因渲染丢信息。
 */
import { mentionPathOfLink } from '@fizz/agent-kit/shared/lib/composer-doc'
import { mentionRuns } from '@fizz/agent-kit/shared/lib/file-mentions'

/** hast 节点的最小形状（只声明这里用到的字段，免得把 hast 类型拖进依赖） */
interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** 不认点名的子树：代码（行内 / 块）与普通链接 */
const SKIP_TAGS = new Set(['code', 'pre', 'a'])

/**
 * 一个 `<a>` 节点 → `mention-chip`；不是点名链接时返回 `null`（原样保留成链接）。
 *
 * 只有「`label` 等于路径最后一段、且地址以 `./` / `/` 开头」的链接才算点名 —— 判据在
 * `composer-doc.ts` 的 `mentionPathOfLink`（那边有单测）。这里只负责把 hast 形状搬过去。
 *
 * `source` 写成 `@路径`：选中复制时拿到的仍是可读的点名，不会复制出一串 markdown 链接。
 */
export function mentionChipOfLink(node: HastNode): HastNode | null {
  const rawHref = typeof node.properties?.href === 'string' ? node.properties.href : ''
  const href = rawHref.startsWith('<') && rawHref.endsWith('>') ? rawHref.slice(1, -1) : rawHref
  const children = node.children ?? []
  // 链接文字里混了别的元素（粗体 / 图片）就不是我们写出去的那种点名
  if (!href || children.some((child) => child.type !== 'text')) return null
  const label = children.map((child) => child.value ?? '').join('')
  const path = mentionPathOfLink(label, href)
  if (!path) return null
  // 目录在链接 URL 末尾带一个 `/`（见 `composer-doc.ts` 的 `mentionLinkOf`）
  const kind = /\/$/.test(href) ? 'dir' : 'file'
  return {
    type: 'element',
    tagName: 'mention-chip',
    properties: { path, source: `@${path}`, kind },
    children: [{ type: 'text', value: `@${path}` }]
  }
}

/** 一段纯文本 → 文字节点与 `mention-chip` 元素的序列（没有点名就是原样一段） */
export function mentionChipsOf(text: string): HastNode[] {
  const runs = mentionRuns(text)
  if (runs.length === 0) return [{ type: 'text', value: text }]
  const output: HastNode[] = []
  let cursor = 0
  for (const run of runs) {
    if (run.start > cursor) output.push({ type: 'text', value: text.slice(cursor, run.start) })
    output.push({
      type: 'element',
      tagName: 'mention-chip',
      // 属性名直接给 `path` / `source`：自定义元素上原样透传成同名的 React prop
      properties: { path: run.path, source: run.source },
      children: [{ type: 'text', value: run.source }]
    })
    cursor = run.end
  }
  if (cursor < text.length) output.push({ type: 'text', value: text.slice(cursor) })
  return output
}

/** rehype 插件本体：就地改 children（与 `groupMarkdownImages` 同一个写法） */
export function mentionChipsPlugin() {
  return (tree: HastNode) => {
    const visit = (node: HastNode): void => {
      if (!node.children) return
      const output: HastNode[] = []
      for (const child of node.children) {
        if (child.type === 'text' && child.value && child.value.includes('@')) {
          output.push(...mentionChipsOf(child.value))
          continue
        }
        if (child.type === 'element' && child.tagName === 'a') {
          // 链接形态是**主路**（输入框只写这种）；认不出就是普通链接，原样留着
          output.push(mentionChipOfLink(child) ?? child)
          continue
        }
        if (child.type === 'element' && child.tagName && SKIP_TAGS.has(child.tagName)) {
          output.push(child)
          continue
        }
        visit(child)
        output.push(child)
      }
      node.children = output
    }
    visit(tree)
  }
}
