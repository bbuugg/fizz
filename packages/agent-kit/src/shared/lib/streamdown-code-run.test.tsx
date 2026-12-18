/**
 * 命令类代码块的「运行」按钮契约：
 * 只有对话里注入了执行通道（`StreamdownCodeRunProvider`）且围栏语言是 shell 系时，
 * Streamdown 的 code 渲染才接管并多出一颗运行按钮；复制 / 下载保持默认；
 * 没有 Provider（文件预览 / 技能预览）、非命令语言、行内代码都必须保持原样。
 *
 * 这条链路穿过第三方库（Streamdown 的 components.code 覆盖 + 导出的 CodeBlock），
 * 用 `react-dom/server` 真渲染一遍钉住 —— 覆盖失效时按钮会静默消失、不会报错。
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MessageResponse } from '@fizz/agent-kit/shared/ai-elements/message'
import { StreamdownCodeRunProvider } from './streamdown-code-run'

function render(markdown: string, withRun: boolean): string {
  const body = <MessageResponse>{markdown}</MessageResponse>
  return renderToStaticMarkup(
    withRun ? (
      <StreamdownCodeRunProvider onRunCommand={async () => {}}>{body}</StreamdownCodeRunProvider>
    ) : (
      body
    )
  )
}

describe('命令类代码块的运行按钮', () => {
  it('注入执行通道时 bash 围栏出现运行按钮，复制 / 下载仍保留', () => {
    const html = render('```bash\nnpm run dev\n```', true)
    expect(html).toContain('data-streamdown="code-block-run-button"')
    expect(html).toContain('在终端执行')
    expect(html).toContain('data-streamdown="code-block-copy-button"')
    expect(html).toContain('data-streamdown="code-block-download-button"')
  })

  it('powershell / cmd 等命令语言同样出现，非命令语言不出现', () => {
    for (const lang of ['powershell', 'pwsh', 'cmd', 'zsh', 'sh', 'console']) {
      expect(render(`\`\`\`${lang}\necho hi\n\`\`\``, true)).toContain(
        'data-streamdown="code-block-run-button"'
      )
    }
    for (const lang of ['python', 'json', 'ts', 'mermaid']) {
      expect(render(`\`\`\`${lang}\necho hi\n\`\`\``, true)).not.toContain(
        'data-streamdown="code-block-run-button"'
      )
    }
  })

  it('没有注入执行通道（文件预览 / 技能预览）不出现运行按钮', () => {
    const html = render('```bash\nnpm run dev\n```', false)
    expect(html).not.toContain('data-streamdown="code-block-run-button"')
    expect(html).toContain('data-streamdown="code-block-copy-button"')
  })

  it('行内代码不出现运行按钮', () => {
    const html = render('`bash`', true)
    expect(html).not.toContain('data-streamdown="code-block-run-button"')
  })
})
