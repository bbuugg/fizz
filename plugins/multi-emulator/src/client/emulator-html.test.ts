/** 防止 srcdoc 的 null URL origin 拦掉合法启动、平台/核心映射丢失，以及可选常亮权限失败遮住正常游戏。 */
import { Script, createContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

vi.mock('virtual:multi-emulator-assets', () => ({
  emulatorAssets: {
    scripts: ['window.example = "</script><div>";'],
    css: '/* </style> */', locale: '{}', extract7z: '', extractzip: ''
  }
}))
import { acceptsEmulatorOrigin, getEmulatorHtml } from './emulator-html'

function bootstrapHarness(hostOrigin = 'https://fizz.test', extra: Record<string, unknown> = {}) {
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
      origin: hostOrigin,
      EmulatorJS: FakeEmulator,
      addEventListener: (name: string, cb: (event: any) => void) => listeners.set(name, cb),
      removeEventListener: (name: string) => listeners.delete(name)
    },
    URL: { createObjectURL: () => 'blob:test' }, Blob, atob,
    setInterval: vi.fn(() => 1), clearInterval: vi.fn(),
    ...extra
  })
  new Script(scripts.at(-1)![1]).runInContext(context)
  const boot = (source = parent, origin = 'https://fizz.test', extraBoot: Record<string, unknown> = {}) => listeners.get('message')!({
    source, origin,
    data: {
      source: 'multi-emulator-parent', type: 'boot', rom: new Uint8Array([1]), name: 'game.nes',
      system: 'nes', core: 'fceumm', report: '{}', coreBytes: new Uint8Array([1]), language: 'en',
      ...extraBoot
    }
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
  it('按启动消息里的平台与核心名映射本地核心、报告和解压 worker', () => {
    const { construct, boot } = bootstrapHarness()
    boot(undefined, undefined, {
      system: 'gba', core: 'mgba', report: '{"core":"mgba"}', coreBytes: new Uint8Array([7, 8])
    })
    expect(construct).toHaveBeenCalledWith(expect.objectContaining({ system: 'gba' }))
    const config = construct.mock.calls[0][0] as { filePaths: Record<string, string> }
    expect(config.filePaths['mgba.json']).toBe('blob:test')
    expect(config.filePaths['mgba-legacy-wasm.data']).toBe('blob:test')
    expect(config.filePaths['mgba-wasm.data']).toBe('blob:test')
    expect(config.filePaths['extract7z.js']).toBe('blob:test')
  })
  it('缺少核心字节时报告失败而不是构造模拟器', () => {
    const { parent, construct, boot } = bootstrapHarness()
    boot(undefined, undefined, { coreBytes: new Uint8Array() })
    expect(construct).not.toHaveBeenCalled()
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error' }), '*')
  })
  it('桌面端 file:// 宿主接受 null / file:// 事件来源启动', () => {
    for (const hostOrigin of ['file://', 'null']) {
      const { parent, construct, boot } = bootstrapHarness(hostOrigin)
      boot(parent, 'https://evil.test')
      expect(construct).not.toHaveBeenCalled()
      boot(parent, 'null')
      expect(construct).toHaveBeenCalledOnce()
    }
    const fileHost = bootstrapHarness('file://')
    fileHost.boot(fileHost.parent, 'file://')
    expect(fileHost.construct).toHaveBeenCalledOnce()
    expect(acceptsEmulatorOrigin('null', 'file://')).toBe(true)
    expect(acceptsEmulatorOrigin('file://', 'null')).toBe(false)
    expect(acceptsEmulatorOrigin('null', 'https://fizz.test')).toBe(false)
  })
  it('gamepad 被权限策略拒绝时 getGamepads 兜底为空，不阻断模拟器构造', () => {
    const denied = new Error('Access to the feature "gamepad" is disallowed by permissions policy.')
    denied.name = 'SecurityError'
    const navigator = { getGamepads: vi.fn(() => { throw denied }) }
    const { boot, construct } = bootstrapHarness('https://fizz.test', { navigator })
    expect(navigator.getGamepads()).toEqual([])
    boot()
    expect(construct).toHaveBeenCalledOnce()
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
    const fs = new Error("Failed to execute 'requestFullscreen' on 'Element': Disallowed by permissions policy.")
    fs.name = 'NotAllowedError'
    listeners.get('unhandledrejection')!({ reason: fs, preventDefault })
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'warning', message: fs.message }), '*')
    listeners.get('unhandledrejection')!({ reason: new Error('WASM failed'), preventDefault })
    expect(parent.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', message: 'WASM failed' }), '*')
  })
})
