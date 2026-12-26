import { Fragment, type ReactNode } from 'react'

/** 轻量、安全的 Markdown 渲染：不执行 HTML，只把常见 Markdown 转成 React 节点。 */

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; lang: string; content: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'blockquote'; text: string }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'hr' }

function splitTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('-')) return false
  const cells = splitTableRow(trimmed)
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell))
}

function startsBlock(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  if (/^(`{3,}|~{3,})/.test(trimmed)) return true
  if (/^#{1,6}\s+/.test(trimmed)) return true
  if (/^>\s?/.test(trimmed)) return true
  if (/^([-*_])(?:\s*\1){2,}\s*$/.test(trimmed)) return true
  if (/^([-*+]|\d+[.)])\s+/.test(line)) return true
  return false
}

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }

    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`]*)?.*$/)
    if (fence) {
      const marker = fence[1][0]
      const minLen = fence[1].length
      const lang = (fence[2] ?? '').trim()
      const body: string[] = []
      i++
      while (i < lines.length) {
        const close = lines[i].match(new RegExp(`^\\s*${marker}{${minLen},}\\s*$`))
        if (close) {
          i++
          break
        }
        body.push(lines[i])
        i++
      }
      blocks.push({ type: 'code', lang, content: body.join('\n') })
      continue
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
      i++
      continue
    }

    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: 'hr' })
      i++
      continue
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''))
        i++
      }
      blocks.push({ type: 'blockquote', text: quote.join('\n') })
      continue
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      blocks.push({ type: 'table', header, rows })
      continue
    }

    const listStart = line.match(/^\s*([-*+]|\d+[.)])\s+/)
    if (listStart) {
      const ordered = /^\d/.test(listStart[1])
      const items: string[] = []
      while (i < lines.length) {
        const current = lines[i]
        const marker = current.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/)
        if (marker) {
          items.push(marker[2])
          i++
          continue
        }
        if (current.trim() && /^\s+/.test(current) && items.length > 0) {
          items[items.length - 1] += `\n${current.trim()}`
          i++
          continue
        }
        break
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }

    // HTML 注释块直接跳过
    if (/^\s*<!--/.test(line)) {
      while (i < lines.length && !lines[i].includes('-->')) i++
      if (i < lines.length) i++
      continue
    }

    const paragraph: string[] = [line.trim()]
    i++
    while (i < lines.length && !startsBlock(lines[i])) {
      paragraph.push(lines[i].trim())
      i++
    }
    blocks.push({ type: 'paragraph', text: paragraph.join('\n') })
  }

  return blocks
}

const INLINE_RE =
  /(`[^`\n]+`|!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)|\[[^\]]+\]\([^)\s]+(?:\s+"[^"]*")?\)|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\n]+\*)/g

function safeHttpUrl(raw: string): string | null {
  const value = raw.trim()
  if (!/^https?:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let key = 0
  INLINE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    const token = match[0]
    if (token.startsWith('`')) {
      nodes.push(
        <code
          key={`c${key++}`}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground"
        >
          {token.slice(1, -1)}
        </code>
      )
    } else if (token.startsWith('![')) {
      const image = token.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/)
      const alt = image?.[1] ?? ''
      const src = safeHttpUrl(image?.[2] ?? '')
      if (src) {
        nodes.push(
          <img
            key={`i${key++}`}
            src={src}
            alt={alt}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="my-3 max-h-96 max-w-full rounded-lg border border-border object-contain"
          />
        )
      } else if (alt) {
        nodes.push(alt)
      }
    } else if (token.startsWith('[')) {
      const link = token.match(/^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/)
      const label = link?.[1] ?? token
      const href = safeHttpUrl(link?.[2] ?? '')
      if (href) {
        nodes.push(
          <a
            key={`a${key++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="break-all text-primary underline underline-offset-2"
          >
            {renderInline(label)}
          </a>
        )
      } else {
        nodes.push(renderInline(label))
      }
    } else if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(
        <strong key={`b${key++}`} className="font-semibold text-foreground">
          {renderInline(token.slice(2, -2))}
        </strong>
      )
    } else if (token.startsWith('~~')) {
      nodes.push(
        <del key={`s${key++}`} className="text-muted-foreground">
          {renderInline(token.slice(2, -2))}
        </del>
      )
    } else if (token.startsWith('*')) {
      nodes.push(
        <em key={`e${key++}`}>{renderInline(token.slice(1, -1))}</em>
      )
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

function withLineBreaks(text: string): ReactNode[] {
  const lines = text.split('\n')
  const out: ReactNode[] = []
  lines.forEach((line, index) => {
    if (index > 0) out.push(<br key={`br${index}`} />)
    out.push(<Fragment key={`l${index}`}>{renderInline(line)}</Fragment>)
  })
  return out
}

const HEADING_CLASS: Record<number, string> = {
  1: 'mt-5 mb-2 text-lg font-semibold text-foreground first:mt-0',
  2: 'mt-5 mb-2 text-base font-semibold text-foreground first:mt-0',
  3: 'mt-4 mb-1.5 text-sm font-semibold text-foreground first:mt-0',
  4: 'mt-3 mb-1 text-sm font-medium text-foreground first:mt-0',
  5: 'mt-3 mb-1 text-xs font-semibold text-muted-foreground first:mt-0',
  6: 'mt-3 mb-1 text-xs font-semibold text-muted-foreground first:mt-0'
}

export function Markdown({ source }: { source: string }) {
  const blocks = parseBlocks(source)
  if (blocks.length === 0) return null
  return (
    <div className="min-w-0">
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading': {
            const Tag = `h${Math.min(Math.max(block.level, 1), 6)}` as 'h1'
            return (
              <Tag key={index} className={HEADING_CLASS[block.level]}>
                {renderInline(block.text)}
              </Tag>
            )
          }
          case 'paragraph':
            return (
              <p key={index} className="my-2 text-sm leading-relaxed break-words text-foreground">
                {withLineBreaks(block.text)}
              </p>
            )
          case 'code':
            return (
              <pre
                key={index}
                className="my-3 overflow-x-auto rounded-xl border border-border bg-muted/50 p-3 font-mono text-xs leading-relaxed text-foreground"
              >
                <code>{block.content}</code>
              </pre>
            )
          case 'blockquote':
            return (
              <blockquote
                key={index}
                className="my-3 border-l-2 border-border pl-3 text-sm leading-relaxed text-muted-foreground"
              >
                {withLineBreaks(block.text)}
              </blockquote>
            )
          case 'hr':
            return <hr key={index} className="my-4 border-border" />
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul'
            return (
              <ListTag
                key={index}
                className={`my-2 space-y-1 pl-5 text-sm leading-relaxed text-foreground ${
                  block.ordered ? 'list-decimal' : 'list-disc'
                }`}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="break-words">
                    {withLineBreaks(item)}
                  </li>
                ))}
              </ListTag>
            )
          }
          case 'table':
            return (
              <div
                key={index}
                className="my-3 overflow-x-auto rounded-xl border border-border"
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="bg-muted/60">
                      {block.header.map((cell, cellIndex) => (
                        <th
                          key={cellIndex}
                          className="border-b border-border px-2.5 py-1.5 font-medium text-foreground"
                        >
                          {renderInline(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex} className="border-b border-border/60 last:border-0">
                        {row.map((cell, cellIndex) => (
                          <td
                            key={cellIndex}
                            className="px-2.5 py-1.5 align-top text-foreground"
                          >
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          default:
            return null
        }
      })}
    </div>
  )
}
