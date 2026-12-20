/** 富工具结果的文本/媒体分离：预算与摘要共用，不把媒体编码序列化成文本。 */
import type { FilePart, ToolResultPart } from 'ai'

type ToolContent = Extract<ToolResultPart['output'], { type: 'content' }>['value']

export function toolOutputContent(output: unknown): ToolContent | undefined {
  if (!output || typeof output !== 'object') return undefined
  const value = output as { type?: string; value?: unknown }
  return value.type === 'content' && Array.isArray(value.value) ? value.value as ToolContent : undefined
}

export function toolOutputFiles(output: unknown): FilePart[] {
  return (toolOutputContent(output) ?? []).flatMap((part): FilePart[] => {
    if (part.type === 'file') {
      return [{ ...part, data: part.data.type === 'data' ? part.data.data : part.data }]
    }
    if (part.type === 'image-data' || part.type === 'file-data') {
      return [{ type: 'file', data: part.data, mediaType: part.mediaType }]
    }
    if (part.type === 'image-url' || part.type === 'file-url') {
      return [{ type: 'file', data: new URL(part.url), mediaType: part.type === 'image-url' ? 'image' : part.mediaType ?? 'application/octet-stream' }]
    }
    return []
  })
}

export function toolOutputText(output: unknown): string {
  const content = toolOutputContent(output)
  if (content) {
    return content.flatMap(part => {
      if (part.type === 'text') return [part.text]
      if (part.type === 'file' && part.data.type === 'text') return [part.data.text]
      return []
    }).join('\n')
  }
  if (typeof output === 'string') return output
  if (output && typeof output === 'object') {
    const o = output as { type?: string; value?: unknown }
    if ((o.type === 'text' || o.type === 'error-text') && typeof o.value === 'string') return o.value
    if (o.type === 'json' || o.type === 'error-json') return JSON.stringify(o.value ?? null)
  }
  return output === undefined ? '' : JSON.stringify(output)
}
