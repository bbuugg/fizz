/** 防止预览 iframe 退回同源、开放远程资源，或把动态内容变成额外脚本。 */
import { describe, expect, it } from 'vitest'
import { officeSandboxDocument } from './sandbox-document'

describe('Office sandbox document', () => {
  it('restricts network requests, document scripts, media and nested frames', () => {
    const html = officeSandboxDocument('/* trusted renderer */', 'aabbcc112233', 'https://app.example.com')
    for (const directive of ["default-src 'none'", "script-src 'nonce-aabbcc112233'", "connect-src 'none'", "frame-src 'none'", "media-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'"]) expect(html).toContain(directive)
    expect(html).not.toContain("script-src 'unsafe-inline'")
    expect(html).toContain('id="content"')
    expect(html).toContain('globalThis.__OFFICE_PARENT_ORIGIN__="https://app.example.com"')
    expect(html).toContain('globalThis.__OFFICE_CONNECT_TOKEN__="aabbcc112233"')
  })
  it('escapes closing script delimiters and parent-origin literals', () => {
    const html = officeSandboxDocument('const text="</ScRiPt><script>";', 'abc', 'https://example.com/</script>')
    expect(html.match(/<\/script>/gi)).toHaveLength(1)
    expect(html).toContain('\\u003c/script>')
  })
  it('rejects invalid nonces rather than allowing attribute injection', () => {
    expect(() => officeSandboxDocument('', '" onclick="bad', 'https://example.com')).toThrow('Invalid CSP nonce')
  })
})
