/**
 * 防回归：Playwright MCP 截图等富工具结果落盘为 `ToolContentOutput` 后，
 * 下一轮重建上下文时必须还原成模型原生 content 输出（text + file），
 * 不能 JSON 化把 base64 当文本；换成不支持图片输入的模型时降级为一行说明。
 */
import { describe, expect, it } from 'vitest'
import { toModelMessages } from './model-messages'

const richOutput = {
  type: 'tool-content' as const,
  content: [
    { type: 'text' as const, text: 'Saved screenshot' },
    { type: 'image' as const, data: 'AAAA', mimeType: 'image/png' }
  ]
}

const history = [
  {
    role: 'assistant' as const,
    parts: [
      {
        type: 'tool-call' as const,
        toolCallId: 'call-1',
        toolName: 'browser_take_screenshot',
        input: { target: 'page' },
        output: richOutput
      }
    ]
  }
]

function toolOutput(messages: Awaited<ReturnType<typeof toModelMessages>>) {
  const toolMessage = messages.find((message) => message.role === 'tool')
  expect(toolMessage).toBeTruthy()
  const content = toolMessage!.content as Array<{ output?: unknown }>
  return content[0]?.output
}

describe('工具结果里的图片内容块', () => {
  it('支持图片输入的模型收到原生的 text + file content 输出', async () => {
    const messages = await toModelMessages(history, { allowImages: true })
    expect(toolOutput(messages)).toEqual({
      type: 'content',
      value: [
        { type: 'text', text: 'Saved screenshot' },
        { type: 'file', data: { type: 'data', data: 'AAAA' }, mediaType: 'image/png' }
      ]
    })
  })

  it('不支持图片输入的模型只拿到文本与省略说明，不带 file 块', async () => {
    const messages = await toModelMessages(history, { allowImages: false })
    expect(toolOutput(messages)).toEqual({
      type: 'text',
      value: 'Saved screenshot\n(1 image(s) omitted because image input is disabled for the current model.)'
    })
  })

  it('失败的工具结果仍走 error-text，不把媒体块塞进错误结果', async () => {
    const messages = await toModelMessages([
      {
        role: 'assistant',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'call-2',
            toolName: 'browser_click',
            input: {},
            output: richOutput,
            isError: true
          }
        ]
      }
    ])
    expect(toolOutput(messages)).toEqual({
      type: 'error-text',
      value: 'Saved screenshot\n(1 media output(s) omitted from failed tool result.)'
    })
  })
})
