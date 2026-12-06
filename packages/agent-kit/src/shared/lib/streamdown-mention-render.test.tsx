/**
 * 消息里「点名 chip」的渲染契约：`@相对路径` 经 rehype 变换成自定义标签 `mention-chip`
 * 之后，Streamdown 会不会真的把它交给 `components` 里的渲染器、属性有没有原样传到。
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
import { WorkspaceFileOpenerProvider } from '@fizz/agent-kit/features/files/open-file'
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

describe('消息里的点名 chip', () => {
  it('@路径 被渲染成有按钮语义的行内文字（可拆行，基线与正文对齐）', () => {
    const html = render('看一下 @src/api/Tag.php 这个文件')
    expect(html).toContain('<span role="button" tabindex="0"')
    expect(html).not.toContain('<button')
    expect(html).toContain('@Tag.php')
    // 完整路径进 title，鼠标悬停能看到
    expect(html).toContain('src/api/Tag.php')
    // ⚠️ 不许出现图标 / flex：那会让基线落到图标底边，整块在行里偏高
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('inline-flex')
  })

  it('没有宿主通道时退回纯文字（不做成点了没反应的按钮）', () => {
    const html = render('看一下 @src/api/Tag.php 这个文件', false)
    expect(html).not.toContain('<button')
    expect(html).not.toContain('role="button"')
    expect(html).toContain('@src/api/Tag.php')
  })

  it('链接形态的点名穿过真实渲染管线（含默认 harden）仍是 chip，不会被挡成 Blocked URL', () => {
    const html = render('看一下 [Tag.php](./src/api/Tag.php) 这个文件', true, true)
    expect(html).not.toContain('Blocked URL')
    expect(html).toContain('<span role="button" tabindex="0"')
    expect(html).toContain('@Tag.php')
  })

  it('长英文文件名有无打开通道都保持完整，并具备行内逐字断行规则', () => {
    const name = `${'a'.repeat(160)}.ts`
    for (const withOpener of [true, false]) {
      const html = render(`先输入一些内容 @src/${name} 后面的文字`, withOpener)
      expect(html).toContain(name)
      expect(html).toContain('inline')
      expect(html).toContain('whitespace-normal break-all')
      expect(html).not.toContain('<button')
      expect(html).not.toContain('inline-block')
      expect(html).not.toContain('whitespace-nowrap')
    }
  })

  it('label 与文件名不一致的链接保持普通链接（不冒充文件）', () => {
    const html = render('[点这里](./src/api/Tag.php)', true, true)
    expect(html).not.toContain('mention-chip')
    expect(html).not.toContain('@Tag.php')
  })
})
