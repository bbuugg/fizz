import { useMemo } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import './readme.css'

/**
 * README 渲染：marked 解析 GFM（含 Markdown 内嵌的 HTML 块/行内标签），
 * DOMPurify 在浏览器里做白名单净化后再注入，避免 XSS 与事件属性。
 *
 * 之前手写的简化解析器会把 `<div align="center">` 之类的 HTML 原样显示成文本，
 * 这里换成成熟解析链路并保留统一的 .gg-readme 样式。
 */

const FORBID_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'textarea',
  'select',
  'button',
  'link',
  'meta',
  'base'
]

const CONFIG = {
  FORBID_TAGS,
  FORBID_ATTR: ['style'],
  ADD_ATTR: ['target', 'rel', 'referrerpolicy', 'loading', 'align', 'width', 'height', 'open'],
  ADD_TAGS: ['details', 'summary', 'picture', 'source']
}

type Purifier = {
  sanitize: (html: string, config?: Record<string, unknown>) => string
  addHook?: (name: string, hook: (node: Element) => void) => void
}

let purifier: Purifier | null | undefined
let hooked = false

function getPurifier(): Purifier | null {
  if (purifier !== undefined) return purifier
  if (typeof window === 'undefined') {
    purifier = null
    return purifier
  }
  const candidate = DOMPurify as unknown as Purifier & ((window: Window) => Purifier)
  const instance = typeof candidate.sanitize === 'function' ? candidate : candidate(window)
  if (!instance || typeof instance.sanitize !== 'function') {
    purifier = null
    return purifier
  }
  if (!hooked && typeof instance.addHook === 'function') {
    hooked = true
    instance.addHook('afterSanitizeAttributes', (node) => {
      if (!node || typeof node.getAttribute !== 'function') return
      if (node.tagName === 'A') {
        const href = node.getAttribute('href') ?? ''
        if (/^https?:\/\//i.test(href)) {
          node.setAttribute('target', '_blank')
          node.setAttribute('rel', 'noopener noreferrer')
        }
      }
      if (node.tagName === 'IMG') {
        node.setAttribute('loading', 'lazy')
        node.setAttribute('referrerpolicy', 'no-referrer')
      }
    })
  }
  purifier = instance
  return purifier
}

/** 仅在无 DOM 的单测环境使用的兜底净化（浏览器始终走 DOMPurify）。 */
function fallbackSanitize(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<(iframe|object|embed|style|form)[\s\S]*?<\/\1>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1=$2#$2')
}

type RenderResult = { kind: 'html'; html: string } | { kind: 'text'; text: string }

export function Markdown({ source }: { source: string }) {
  const result = useMemo<RenderResult>(() => {
    const input = source ?? ''
    try {
      const parsed = marked.parse(input, { gfm: true, breaks: false, async: false })
      const raw = typeof parsed === 'string' ? parsed : ''
      const instance = getPurifier()
      const html = instance ? instance.sanitize(raw, CONFIG) : fallbackSanitize(raw)
      return { kind: 'html', html }
    } catch {
      return { kind: 'text', text: input }
    }
  }, [source])

  if (result.kind === 'text') {
    return <div className="gg-readme whitespace-pre-wrap">{result.text}</div>
  }
  if (!result.html) return null
  return <div className="gg-readme" dangerouslySetInnerHTML={{ __html: result.html }} />
}
