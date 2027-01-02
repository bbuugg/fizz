/**
 * Streamdown 的接入配置 —— MessageResponse（正文）与 ReasoningContent（思考）共用，
 * 调用点先 `const streamdownOptions = useStreamdownOptions()` 再展开
 * `{...streamdownOptions}`（放在自己的 props 展开之前，允许调用方覆盖）。
 *
 * Streamdown 2.x 默认是「文档阅读器」形态，这里收敛成聊天流的形态：
 * - **行号**：代码块每行带行号，吃掉 40px 横向空间 → 关；
 * - **表格工具条**：表格顶上悬着一排复制 / 下载 / 全屏按钮，多占一行 → 关；
 *   代码块的复制按钮保留（代码是聊天里最常被复用的内容）；
 * - **语法高亮**：2.x 把高亮拆成了外部插件，不接 `plugins.code` 代码块就是**纯文本**。
 *   主题来自 `lib/code-theme.ts` 的 `useCodeTheme()` —— 跟着**当前配色主题**走
 *   （与工具卡的 CodeBlock、Monaco 编辑器同一份 `--syntax-*`）。
 * - **图片**：Streamdown 自带的图片控件只有「下载」，**没有**点击放大，所以用
 *   `components.img` 覆盖成可点开全屏查看器的图（`ai-elements/markdown-image.tsx`，查看器是
 *   共享的 `shared/ui/image-viewer.tsx`）。副作用：Streamdown 的 `image-wrapper`（悬浮暗角 +
 *   自带下载控件）随之被换掉，那个下载按钮由我们的组件自己重新做了一份。
 *
 * 视觉上的收敛（拆卡片、单层描边、13px）见 styles.css 的 `.sd-md` 段。
 */
import { useContext, useMemo } from 'react'
import { createCodePlugin } from '@streamdown/code'
import type { Components, StreamdownProps } from 'streamdown'
import { defaultRehypePlugins, parseMarkdownIntoBlocks } from 'streamdown'
import { math as mathPlugin } from '@streamdown/math'
import { mermaid as mermaidPlugin } from '@streamdown/mermaid'
import { cjk as cjkPlugin } from '@streamdown/cjk'
import { MarkdownImage } from '@fizz/agent-kit/shared/ai-elements/markdown-image'
import { markdownLinkSafety } from '@fizz/agent-kit/shared/ai-elements/markdown-link'
import { MentionChipElement } from '@fizz/agent-kit/features/chat/file-mentions'
import { QuoteCardElement, quoteCardsPlugin } from '@fizz/agent-kit/features/chat/quote-cards'
import { PasteCardElement, pasteCardsPlugin } from '@fizz/agent-kit/features/chat/paste-cards'
import { mentionChipsPlugin } from '@fizz/agent-kit/shared/lib/streamdown-mentions'
import {
  StreamdownCodeBlock,
  StreamdownCodeRunContext
} from '@fizz/agent-kit/shared/lib/streamdown-code-run'
import { useCodeTheme } from '@fizz/agent-kit/shared/lib/code-theme'
import '../ai-elements/message-image-grid.css'

type MarkdownNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: MarkdownNode[]
}

// Streamdown parses streaming blocks separately. Keep neighboring image candidates
// in the same block so the sanitized tree can decide whether they really form a gallery.
function parseImageBlocks(markdown: string): string[] {
  const blocks: string[] = []
  const startsWithImage = (block: string) => /^ {0,3}!\[/.test(block)
  for (const block of parseMarkdownIntoBlocks(markdown)) {
    const previous = blocks.at(-1)
    if (previous && startsWithImage(previous) && startsWithImage(block)) {
      blocks[blocks.length - 1] = `${previous.trimEnd()}\n\n${block}`
    } else blocks.push(block)
  }
  return blocks
}

const isWhitespace = (node: MarkdownNode) => node.type === 'text' && !node.value?.trim()

function groupMarkdownImages() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode): void => {
      if (!node.children) return
      const output: MarkdownNode[] = []
      let images: MarkdownNode[] = []
      let originals: MarkdownNode[] = []
      const flush = () => {
        if (images.length > 1) {
          output.push({ type: 'element', tagName: 'div', properties: { className: ['message-image-grid'] }, children: images })
        } else output.push(...originals)
        images = []
        originals = []
      }
      for (const child of node.children) {
        const content = child.tagName === 'p' ? child.children?.filter((item) => !isWhitespace(item)) : undefined
        if (content?.length && content.every((item) => item.tagName === 'img' || item.tagName === 'br') && content.some((item) => item.tagName === 'img')) {
          images.push(...content.filter((item) => item.tagName === 'img'))
          originals.push(child)
        } else if (images.length && isWhitespace(child)) {
          originals.push(child)
        } else {
          flush()
          visit(child)
          output.push(child)
        }
      }
      flush()
      node.children = output
    }
    visit(tree)
  }
}

/**
 * 与主题无关的固定选项（模块级常量：跨组件、跨渲染保持同一份对象，
 * 免得 Streamdown 每次都当新 props 处理）。
 */
const BASE_OPTIONS = {
  lineNumbers: false,
  controls: { table: false },
  // 第三方默认确认框只有 z-50，会被手机页面栈遮住；改用统一宿主弹层和外链通道。
  linkSafety: markdownLinkSafety,
  parseMarkdownIntoBlocksFn: parseImageBlocks,
  // 图片没有内置的放大预览，用自定义渲染补一个（保留 Streamdown 传来的 img className）。
  // ⚠️ Streamdown 的 `Components` 索引签名把自定义组件的 props 定成
  // `Record<string, unknown> & ExtraProps`，与标准 img props 类型不兼容（函数参数逆变），
  // 直接写会 TS2322；这里显式桥接到 `Components`，组件内部仍按标准 img props 使用。
  components: {
    img: MarkdownImage
  } as unknown as Components
} satisfies Partial<StreamdownProps>

/**
 * 输入框序列化出来的自定义内容：文件点名、消息引用和粘贴原文卡片。
 *
 * 这组 rehype 插件不能放进所有 Markdown 的公共配置：AI 回复可能复述相同的链接、
 * `@路径` 或代码围栏，消息展示应该保持原文，不应被误转成用户输入控件。
 */
const COMPOSER_CONTENT_OPTIONS = {
  // 这些插件必须排在默认插件（含 sanitize / harden）之后：自定义标签提前注入会被
  // sanitize 当成未知标签拆掉。点名先处理链接，再由引用插件处理引用链接。
  rehypePlugins: [mentionChipsPlugin, quoteCardsPlugin, pasteCardsPlugin],
  components: {
    'mention-chip': MentionChipElement,
    'quote-card': QuoteCardElement,
    'paste-card': PasteCardElement
  } as unknown as Components
} satisfies Partial<StreamdownProps>

/** 与主题无关的插件（`code` 要按主题现建，见下面，不在这里） */
const BASE_PLUGINS = {
  math: mathPlugin,
  mermaid: mermaidPlugin,
  cjk: cjkPlugin
}

/**
 * 当前主题下的 Streamdown 渲染选项：`shikiTheme` 与 `plugins.code` 都取同一对
 * `[亮, 暗]` Shiki 主题，换主题 / 改自定义代码色时会自动重建。
 */
export function useStreamdownOptions({ parseComposerContent = false, beforeHardenRehypePlugins }: {
  parseComposerContent?: boolean
  /**
   * 插在默认 `harden` 之前的 rehype 插件（如 markdown 预览把相对图片引用改写成工作区
   * 路径的中间协议）。必须排在 `raw` / `sanitize` 之后、`harden` 之前：早了会被 sanitize
   * 按未知协议剥掉，晚了 `<img>` 已经被 harden 替换成 `[Image blocked: …]`。
   */
  beforeHardenRehypePlugins?: NonNullable<StreamdownProps['rehypePlugins']>
} = {}): Partial<StreamdownProps> {
  const { shiki } = useCodeTheme()
  const runCommand = useContext(StreamdownCodeRunContext)
  return useMemo(
    () => ({
      ...BASE_OPTIONS,
      rehypePlugins: [
        ...Object.entries(defaultRehypePlugins).flatMap(([name, plugin]) =>
          name === 'harden' && beforeHardenRehypePlugins?.length
            ? [...beforeHardenRehypePlugins, plugin]
            : [plugin]
        ),
        groupMarkdownImages,
        ...(parseComposerContent ? COMPOSER_CONTENT_OPTIONS.rehypePlugins : [])
      ],
      components: {
        ...BASE_OPTIONS.components,
        // 对话里注入了执行通道才接管 code 渲染（命令类围栏多一颗运行按钮）；其余场景保持默认
        ...(runCommand ? { code: StreamdownCodeBlock } : {}),
        ...(parseComposerContent ? COMPOSER_CONTENT_OPTIONS.components : {})
      } as Components,
      shikiTheme: shiki,
      plugins: { ...BASE_PLUGINS, code: createCodePlugin({ themes: shiki }) }
    }),
    [parseComposerContent, shiki, runCommand, beforeHardenRehypePlugins]
  )
}
