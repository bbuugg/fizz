/** 用户 Markdown 不得执行脚本、注入全局样式或通过 id/name 污染宿主 DOM。 */
export const previewElements = ['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 's', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'img', 'span', 'div']
export const previewAttributes = ['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'start']
const options = { ALLOWED_TAGS: [...previewElements, '#text'], ALLOWED_ATTR: previewAttributes, ALLOW_ARIA_ATTR: false, ALLOW_DATA_ATTR: false, KEEP_CONTENT: false }
let purifier: Promise<typeof import('dompurify')['default']> | undefined
function loadPurifier() { return purifier ??= import('dompurify').then(module => module.default) }
export async function cleanHtmlForExport(html: string): Promise<string> {
  return (await loadPurifier()).sanitize(html, options)
}
type PreviewElement = HTMLElement & { setHTML?: (html: string, options: { sanitizer: { elements: string[]; attributes: string[] } }) => void }
export async function setPreviewHtml(element: PreviewElement, html: string, current: () => boolean = () => true, sanitize = cleanHtmlForExport): Promise<void> {
  if (element.setHTML) {
    if (current()) element.setHTML(html, { sanitizer: { elements: previewElements, attributes: previewAttributes } })
  } else {
    const safe = await sanitize(html)
    if (current()) element.innerHTML = safe
  }
}
