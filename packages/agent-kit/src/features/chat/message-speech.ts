/** 把 AI 的 Markdown 正文转换成适合 TTS 的自然文本；不影响消息本身的 Markdown 渲染。 */

/**
 * 去掉 Markdown 的排版语法，但保留用户实际能读到的文字。
 * 这里不使用 HTML 渲染再取 textContent：消息内容是不可信文本，且渲染器里的代码、链接和
 * 数学扩展会让这种做法变得不可预测。这个轻量转换覆盖模型常用的 CommonMark/GFM 写法。
 */
export function markdownToSpeechText(input: string): string {
  let text = input.replace(/\r\n?/g, '\n')

  // 图片 / 链接只读可见标签；不要把 URL、文件路径和 Markdown 尾部带进语音。
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')

  // 围栏保留代码内容，去掉围栏和语言标记；行内代码也只读代码本身。
  text = text.replace(/^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^\s*\1\s*$/gm, '$2')
  text = text.replace(/`([^`\n]+)`/g, '$1')

  // HTML 标签是展示层语法，实体先还原常见的文字实体。
  text = text.replace(/<https?:\/\/[^>]+>/g, (value) => value.slice(1, -1))
  text = text.replace(/<[^>\n]+>/g, '')
  text = text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")

  // 行首标题、引用、列表标记和任务框只保留内容。
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*[-*_](?:\s*[-*_]){2,}\s*$/gm, '')

  // 表格分隔线没有朗读内容；表格列用空格连接，避免读出竖线。
  text = text.replace(/^\s*\|?(?:[ \t]*:?-+:?[ \t]*\|?)+[ \t]*$/gm, '')
  text = text.replace(/[ \t]*\|[ \t]*/g, ' ')

  // 删除强调、删除线和转义符号。只在成对标记上处理，普通星号 / 下划线不会被误吞。
  text = text
    .replace(/(\*\*|__)([\s\S]*?)\1/g, '$2')
    .replace(/(~~)([\s\S]*?)\1/g, '$2')
    .replace(/([*_])([^\n]*?)\1/g, '$2')
    .replace(/\\([\\`*_[\]{}()#+.!>~|])/g, '$1')

  return text
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 消息朗读只取可见正文，不把思考、工具参数或结果读出来。 */
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { TTS_NONE_PROVIDER_ID } from '@fizz/plugin/tts'
import { plainTextOfComposer } from '@fizz/agent-kit/shared/lib/composer-doc'

export function messageSpeechText(message: AgentChatMessage): string {
  return markdownToSpeechText(plainTextOfComposer(message.parts
    .filter(part => part.type === 'text')
    .map(part => part.type === 'text' ? part.text : '')
    .join('\n\n'))).trim()
}

export function canReadMessage(message: AgentChatMessage, providerId: string): boolean {
  return providerId !== TTS_NONE_PROVIDER_ID && message.role === 'assistant' && !!messageSpeechText(message)
}
