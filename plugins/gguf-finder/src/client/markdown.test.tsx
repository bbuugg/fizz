/**
 * 防回归：README 里常见的「加粗 + 链接 + 行内代码」混排不能卡死渲染，
 * 内嵌 HTML（居中 banner / img / details）要按 HTML 正常渲染，且脚本被移除。
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from './markdown'

function render(source: string): string {
  return renderToStaticMarkup(<Markdown source={source} />)
}

describe('Markdown 渲染', () => {
  it('加粗、链接、行内代码混排正常渲染', () => {
    const html = render(
      '这是 **加粗** 和 [链接](https://hf-mirror.com/Qwen) 以及 `q4_k_m` 的说明。\n\n- 支持 **多行**\n- 支持 `q8_0`'
    )
    expect(html).toContain('<strong>加粗</strong>')
    expect(html).toContain('href="https://hf-mirror.com/Qwen"')
    expect(html).toContain('<code>q4_k_m</code>')
  })

  it('内嵌 HTML 按 HTML 渲染而不是原样显示标签', () => {
    const html = render(
      '<div align="center">\n  <img src="https://example.com/banner.png" alt="banner" width="320">\n  <h1>标题</h1>\n</div>\n\n<script>alert(1)</script>\n\n<details><summary>展开</summary>内容</details>'
    )
    expect(html).toContain('<div align="center">')
    expect(html).toContain('<img src="https://example.com/banner.png" alt="banner" width="320">')
    expect(html).toContain('<details><summary>展开</summary>')
    expect(html).not.toContain('&lt;div')
    expect(html).not.toContain('<script>')
  })

  it('表格、引用与代码块正常渲染', () => {
    const html = render(
      '> 引用里有 **强调**\n\n| 量化 | 大小 |\n| --- | --- |\n| Q4 | 4 GB |\n\n```bash\nllama-cli -m model.gguf\n```'
    )
    expect(html).toContain('<blockquote>')
    expect(html).toContain('<table>')
    expect(html).toContain('<pre><code class="language-bash">')
    expect(html).toContain('llama-cli -m model.gguf')
  })
})
