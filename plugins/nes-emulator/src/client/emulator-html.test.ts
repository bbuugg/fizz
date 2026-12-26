/** 防止 srcdoc 的 null URL origin 拦掉合法启动，以及可选常亮权限失败遮住正常游戏。 */
import { Script, createContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

vi.mock('virtual:nes-emulator-assets', () => ({
  emulatorAssets: {
    scripts: ['window.example = "</script><div>";'],
    css: '/* </style> */', locale: '{}', extract7z: '', extractzip: '',
    coreBase64: '', report: '{}'
  }
}))
import { getEmulatorHtml } from './emulator-html'

function bootstrapHarness() {
  const scripts = [...getEmulatorHtml().matchAll(/<script>([\s\S]*?)<\/script>/g)]
  const listeners = new Map<string, (event: any) => void>()
  const emulatorEvents = new Map<string, () => void>()
  const parent = { postMessage: vi.fn() }
  const construct = vi.fn()
  class FakeEmulator {
    constructor(_selector: string, config: unknown) { construct(config) }
    on(name: string, callback: () => void) { emulatorEvents.set(name, callback) }
    startGameError() {}
  }
  const context = createContext({
    // about:srcdoc 的 URL origin 是 null，窗口的安全源继承宿主。
    parent, location: { origin: 'null' },
    window: {
      origin: 'https://fizz.test',
      EmulatorJS: FakeEmulator,
      addEventListener: (name: string, cb: (event: any) => void) => listeners.set(name, cb),
      removeEventListener: (name: string) => listeners.delete(name)
    },
    URL: { createObjectURL: () => 'blob:test' }, Blob, atob,
    setInterval: vi.fn(() => 1), clearInterval: vi.fn()
  })
  new Script(scripts.at(-1)![1]).runInContext(context)
  const boot = (source = parent, origin = 'https://fizz.test') => listeners.get('message')!({
    source, origin,
    data: { source: 'nes-emulator-parent', type: 'boot', rom: new Uint8Array([1]), language: 'en' }
  })
  return { parent, construct, listeners, emulatorEvents, boot }
}

describe('emulator iframe', () => {
  it('转义内联资源的结束标签并缓存 HTML', () => {
    const html = getEmulatorHtml()
    expect(html).not.toContain('</script><div>')
    expect(html).not.toContain('/* </style> */')
    expect(html).toContain("connect-src blob: data:")
    expect(getEmulatorHtml()).toBe(html)
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    expect(scripts).toHaveLength(2)
    for (const script of scripts) expect(() => new Script(script[1])).not.toThrow()
  })
  it('srcdoc 的 location.origin 为 null 时仍接受父窗口的合法启动消息', () => {
    const { parent, construct, listeners, boot } = bootstrapHarness()
    boot({ postMessage: vi.fn() })
    boot(parent, 'https://evil.test')
    boot(parent, 'null')
    expect(construct).not.toHaveBeenCalled()
    boot()
    expect(construct).toHaveBeenCalledWith(expect.objectContaining({
      system: 'nes', startOnLoad: false, threads: false, language: 'en-US'
    }))
    expect(listeners.has('message')).toBe(false)
  })
  it('运行中常亮权限被拒绝只报告警告，真实运行错误仍然报告失败', () => {
    const { boot, emulatorEvents, listeners, parent } = bootstrapHarness()
    boot()
    emulatorEvents.get('start')!()
    parent.postMessage.mockClear()
    const preventDefault = vi.fn()
    listeners.get('unhandledrejection')!({
      reason: { name: 'NotAllowedError', message: 'Wake Lock permission request denied' }, preventDefault
    })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'warning' }), '*')
    listeners.get('unhandledrejection')!({ reason: new Error('WASM failed'), preventDefault })
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', message: 'WASM failed' }), '*')
  })
})
