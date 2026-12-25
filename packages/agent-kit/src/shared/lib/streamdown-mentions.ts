/**
 * rehype 插件：把正文里的**点名链接**（`[Tag.php](./src/api/Tag.php)`）变成可点的文件 chip。
 *
 * 单独成文件（不放在 `streamdown.ts` 里）：那份要引 Streamdown / 代码高亮 / 主题那一大串
 * 浏览器侧依赖，而这里**只做 hast 变换** —— 拆开之后能在 node 环境直接单测（见同名
 * `.test.ts`），插件的行为（认哪段、跳过哪些子树、切完能否还原原文）才有东西钉住。
 *
 * 只认**链接形态**：输入框里真正选中的文件点名写出去就是这种链接（见 `composer-doc.ts`
 * 的 `mentionLinkOf`），判据是 `label === basename(路径)` 且地址以 `./` / `/` 开头。
 *
 * ⚠️ **不猜正文里的 `@路径` 文本**：手打 `@` 却没在补全里选中文件时，那段只是普通文字；
 * 用正则去猜「哪段像文件」会把用户随手写的 `@src/x.ts` / `@Foo.md` 变成点不开的假点名
 * （老消息里的 `@路径` 也按普通文字展示，不再转 chip）。
 *
 * 注入的是自定义标签 `mention-chip`：`components` 里同名的渲染器负责画成 chip，
 * `path` / `source` 原样传成同名 props。子节点保留可读的点名文本，所以选中复制拿到的
 * 仍是 `@相对路径`，不因渲染丢信息。
 */
import { mentionRefOfLink } from '@fizz/agent-kit/shared/lib/composer-doc'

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
  const mention = mentionRefOfLink(label, href)
  if (!mention) return null
  if (mention.kind === 'skill') {
    return {
      type: 'element',
      tagName: 'mention-chip',
      properties: {
        kind: 'skill',
        id: mention.id,
        label: mention.label,
        source: `@${mention.label}`
      },
      children: [{ type: 'text', value: `@${mention.label}` }]
    }
  }
  // 目录在链接 URL 末尾带一个 `/`（见 `composer-doc.ts` 的 `mentionLinkOf`）
  const kind = mention.kind === 'dir' ? 'dir' : 'file'
  return {
    type: 'element',
    tagName: 'mention-chip',
    properties: { path: mention.id, source: `@${mention.id}`, kind },
    children: [{ type: 'text', value: `@${mention.id}` }]
  }
}

/** rehype 插件本体：就地改 children（与 `groupMarkdownImages` 同一个写法） */
export function mentionChipsPlugin() {
  return (tree: HastNode) => {
    const visit = (node: HastNode): void => {
      if (!node.children) return
      const output: HastNode[] = []
      for (const child of node.children) {
        if (child.type === 'element' && child.tagName === 'a') {
          // 链接形态是唯一入口；认不出就是普通链接，原样留着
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
