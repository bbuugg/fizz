/** 防止浏览器地址泄露查询串、缩放后点偏，以及录制时把输入带进脚本。 */
import { describe, expect, it } from 'vitest'
import {
  addressTarget,
  boxBetween,
  historyUrl,
  mapPoint,
  recordStep,
  serviceUrls,
  testScript
} from './browser-utils'

describe('browser navigation', () => {
  it('recognizes localhost and uses HTTPS for domains', () => {
    expect(addressTarget('localhost:5173')).toBe('http://localhost:5173/')
    expect(addressTarget(' example.com/path ')).toBe('https://example.com/path')
    expect(addressTarget('搜索 文档')).toContain(encodeURIComponent('搜索 文档'))
    expect(addressTarget('javascript:alert(1)')).toBe('')
    expect(addressTarget('file:///tmp')).toBe('')
    expect(addressTarget('https://me:test@example.com')).toBe('')
  })
  it('keeps project links scoped to loopback origins from output', () => {
    expect(
      serviceUrls(
        'http://localhost:\x1b[1m5173\x1b[0m/?q=ignore http://localhost:5173/x https://example.com:1234 http://0.0.0.0:8080'
      )
    ).toEqual(['http://localhost:5173/', 'http://localhost:8080/'])
    expect(historyUrl('https://me:test@example.com/path?code=abc#token')).toBe('https://example.com/path')
  })
})

describe('browser canvas', () => {
  it('maps to CSS pixels even after scrolling a zoomed image', () => {
    const rect = { left: -200, top: 20, width: 640, height: 400 } as DOMRect
    expect(mapPoint(rect, { x: 120, y: 220 }, { width: 1280, height: 800 })).toEqual({ x: 640, y: 400 })
    expect(mapPoint(rect, { x: 900, y: -50 }, { width: 1280, height: 800 })).toEqual({ x: 1279, y: 0 })
    expect(boxBetween({ x: 18, y: 25 }, { x: 3, y: 15 })).toEqual({ x: 3, y: 15, width: 15, height: 10 })
  })
  it('excludes pasted input, text keys and motion from recordings', () => {
    expect(recordStep({ kind: 'text', text: 'private' })).toBeUndefined()
    expect(
      recordStep({
        kind: 'key',
        type: 'keyDown',
        key: 'a',
        code: 'KeyA',
        text: 'a',
        windowsVirtualKeyCode: 65
      })
    ).toBeUndefined()
    expect(recordStep({ kind: 'mouse', type: 'mouseMoved', button: 'left', x: 25, y: 9 })).toBeUndefined()
    const click = recordStep({ kind: 'mouse', type: 'mouseReleased', button: 'left', x: 25, y: 9 })!
    const script = testScript([click], {
      width: 800,
      height: 600,
      scheme: null,
      systemScheme: 'light',
      dpr: 1,
      fps: 10,
      touch: false,
      mode: 'desktop',
      idleMinutes: 0,
      quality: 70
    })
    expect(script).toContain('page.mouse.click(25, 9)')
  })
})
