/**
 * 消息里「点名 chip」的渲染契约：输入框写出去的链接形态
 * `[文件名](./路径)` 经 rehype 变换成自定义标签 `mention-chip` 之后，Streamdown 会不会
 * 真的把它交给 `components` 里的渲染器、属性有没有原样传到；手打的 `@路径` 纯文本则必须
 * 保持普通文字，不能被猜成可点 chip。
 *
 * 这条链路穿过了第三方库（Streamdown → react-markdown 的组件映射），只看代码无法确认，
 * 所以用 `react-dom/server` 真渲染一遍钉住 —— 它挂了的表现是「chip 退化成一段文字」，
 * 没有报错、只有肉眼看消息才发现。
 * 长文件名必须保留可拆行的 span；不能退回原生按钮，导致整枚换行或溢出。
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Streamdown, defaultRehypePlugins } from 'streamdown'
import { MentionChipElement } from '@fizz/agent-kit/features/chat/file-mentions'
import { MessageResponse } from '@fizz/agent-kit/shared/ai-elements/message'
import { WorkspaceFileOpenerProvider } from '@fizz/agent-kit/features/files/open-file'
import { quoteLinkOf } from '@fizz/contracts/quote-pointer'
import { mentionChipsPlugin } from './streamdown-mentions'

function render(text: string, withOpener = true, production = false): string {
  const tree = (
    <Streamdown
      rehypePlugins={
        // `production` = 与 `streamdown.ts` 里那份数组同序：默认插件（含 rehype-harden）
        // 在前，点名插件在后。链接形态的点名要靠它证明「harden 不会先把它挡成 Blocked URL」。
        (production
          ? [...Object.values(defaultRehypePlugins), mentionChipsPlugin]
          : [mentionChipsPlugin]) as never
      }
      components={{ 'mention-chip': MentionChipElement } as never}
    >
      {text}
    </Streamdown>
  )
  return renderToStaticMarkup(
    withOpener ? (
      <WorkspaceFileOpenerProvider value={{ root: '/ws', open: () => {} }}>
        {tree}
      </WorkspaceFileOpenerProvider>
    ) : (
      tree
    )
  )
}

function renderMessageResponse(text: string, parseComposerContent = false): string {
  return renderToStaticMarkup(
    <WorkspaceFileOpenerProvider value={{ root: '/ws', open: () => {} }}>
      <MessageResponse parseComposerContent={parseComposerContent}>{text}</MessageResponse>
    </WorkspaceFileOpenerProvider>
  )
}

describe('消息里的点名 chip', () => {
  it('链接形态的点名渲染成「图标 + 文件名」的行内 chip（可拆行，不再显示 @）', () => {
    const html = render('看一下 [Tag.php](./src/api/Tag.php) 这个文件')
    expect(html).toContain('<span role="button" tabindex="0"')
    expect(html).not.toContain('<button')
    expect(html).toContain('Tag.php')
    expect(html).not.toContain('@Tag.php')
    // 完整路径进 title，鼠标悬停能看到
    expect(html).toContain('src/api/Tag.php')
    // 文件类型图标是用户要的；只要**外壳**仍是 inline（图标自带 inline-block 包一层）
    expect(html).toContain('<svg')
    expect(html).not.toContain('inline-flex')
  })

  it('手打没选中的 @路径 只是普通文字，不会被猜成可点 chip', () => {
    for (const text of ['看一下 @src/api/Tag.php 这个文件', '请 @Dockerfile 帮忙', '改 @Foo.md']) {
      const html = render(text, true, true)
      expect(html).not.toContain('role="button"')
      expect(html).not.toContain('mention-chip')
    }
    expect(render('看一下 @src/api/Tag.php 这个文件', true, true)).toContain('@src/api/Tag.php')
    expect(render('请 @Dockerfile 帮忙', true, true)).toContain('@Dockerfile')
  })

  it('没有宿主通道时退回纯文字（不做成点了没反应的按钮）', () => {
    const html = render('看一下 [Tag.php](./src/api/Tag.php) 这个文件', false)
    expect(html).not.toContain('<button')
    expect(html).not.toContain('role="button"')
    expect(html).toContain('Tag.php')
  })

  it('链接形态的点名穿过真实渲染管线（含默认 harden）仍是 chip，不会被挡成 Blocked URL', () => {
    const html = render('看一下 [Tag.php](./src/api/Tag.php) 这个文件', true, true)
    expect(html).not.toContain('Blocked URL')
    expect(html).toContain('<span role="button" tabindex="0"')
    expect(html).toContain('Tag.php')
    expect(html).not.toContain('@Tag.php')
  })

  it('目录点名用文件夹图标且不可点（文件面板只认文件）', () => {
    const html = render('看一下 [src](./src/) 这个目录', true, true)
    expect(html).toContain('lucide-folder')
    expect(html).toContain('src')
    expect(html).not.toContain('role="button"')
  })

  it('长英文文件名有无打开通道都保持完整，并具备行内逐字断行规则', () => {
    const name = `${'a'.repeat(160)}.ts`
    for (const withOpener of [true, false]) {
      const html = render(`先输入一些内容 [${name}](./src/${name}) 后面的文字`, withOpener)
      expect(html).toContain(name)
      expect(html).toContain('inline')
      expect(html).toContain('whitespace-normal break-all')
      expect(html).not.toContain('<button')
      expect(html).not.toContain('inline-flex')
      expect(html).not.toContain('whitespace-nowrap')
    }
  })

  it('label 与文件名不一致的链接保持普通链接（不冒充文件）', () => {
    const html = render('[点这里](./src/api/Tag.php)', true, true)
    expect(html).not.toContain('mention-chip')
    expect(html).not.toContain('@Tag.php')
  })
})

describe('MessageResponse 中输入框专用内容的解析范围', () => {
  const composerContent = [
    '文件 [Tag.php](./src/api/Tag.php) 以及普通 @src/manual.ts',
    quoteLinkOf({
      messageId: 'm1',
      text: '被引用内容',
      start: 0,
      end: 5,
      prefix: '',
      suffix: '',
      source: 'Tag.php',
      comment: ''
    }),
    '```pasted-text\n粘贴原文内容\n```'
  ].join('\n\n')

  it('默认不把普通 Markdown 中的相似内容转成输入框专用卡片', () => {
    const html = renderMessageResponse(composerContent)

    expect(html).toContain('@src/manual.ts')
    expect(html).not.toContain('role="button"')
    expect(html).toContain('被引用内容')
    expect(html).not.toContain('data-quote-card=""')
    expect(html).not.toContain('data-paste-card=""')
  })

  it('显式开启时仍解析用户输入中携带的引用、文件点名和粘贴原文，手打的 @ 仍是文字', () => {
    const html = renderMessageResponse(composerContent, true)

    expect(html).toContain('role="button"')
    expect(html).toContain('data-quote-card=""')
    expect(html).not.toContain('/fizz-quote?')
    expect(html).toContain('data-paste-card=""')
    expect(html).toContain('@src/manual.ts')
    expect(html).not.toContain('在文件面板中打开 src/manual.ts')
  })
})
