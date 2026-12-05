/** 防止可预览的文本产物（尤其 HTML）没有出现在助手消息下方，或普通源码误挂入口。 */
import { describe, expect, it } from 'vitest'
import type { AgentChatMessage, AgentMessagePart } from '@fizz/contracts/types'
import { presentedDocsOf } from './artifacts'

const successfulWrite = (path: string): AgentMessagePart =>
  ({
    type: 'tool-call',
    toolCallId: path,
    toolName: 'write',
    input: { file_path: path },
    output: '<content>\nCreated file\n</content>'
  }) as AgentMessagePart

const assistantMessage = (...parts: AgentMessagePart[]): AgentChatMessage => ({
  id: 'assistant-1',
  role: 'assistant',
  parts,
  createdAt: 0
})

describe('presentedDocsOf', () => {
  it('只识别有预览视图的文档，不把普通源码当成交付物', () => {
    expect(
      presentedDocsOf(
        assistantMessage(
          successfulWrite('docs/guide.md'),
          successfulWrite('site/index.HTML'),
          successfulWrite('assets/diagram.svg'),
          successfulWrite('data/report.csv'),
          successfulWrite('src/app.tsx'),
          successfulWrite('src/config.json')
        )
      ).map(({ path }) => path)
    ).toEqual(['docs/guide.md', 'site/index.HTML', 'assets/diagram.svg'])
  })

  it('does not present binary, media, or unknown extensions', () => {
    expect(
      presentedDocsOf(
        assistantMessage(
          successfulWrite('images/cover.png'),
          successfulWrite('archive.zip'),
          successfulWrite('notes.unknown')
        )
      )
    ).toEqual([])
  })

  it('only presents successfully written files from assistant messages', () => {
    const failed = {
      ...successfulWrite('docs/failure.html'),
      isError: true
    } as AgentMessagePart
    expect(presentedDocsOf(assistantMessage(failed))).toEqual([])
    expect(
      presentedDocsOf({ ...assistantMessage(successfulWrite('docs/guide.md')), role: 'user' })
    ).toEqual([])
  })
})
