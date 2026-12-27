/** 纯 Node 的 iframe 协议假宿主：不渲染 DOM、不执行第三方运行时、不访问网络。 */
import { Script, createContext } from 'node:vm'
import { vi } from 'vitest'

export class FrameElement {
  style: Record<string, string> = {}
  attrs = new Map<string, string>()
  listeners = new Map<string, Array<(event: any) => void>>()
  children: FrameElement[] = []
  src = ''
  href = ''
  tagName = ''
  clientWidth = 640
  clientHeight = 480
  onload?: () => void
  classList = { add: vi.fn(), remove: vi.fn(), contains: () => false }
  setAttribute(key: string, value: string) { this.attrs.set(key, value) }
  getAttribute(key: string) { return this.attrs.get(key) ?? null }
  addEventListener(name: string, fn: (event: any) => void) {
    this.listeners.set(name, [...this.listeners.get(name) ?? [], fn])
  }
  removeEventListener(name: string, fn: (event: any) => void) {
    this.listeners.set(name, (this.listeners.get(name) ?? []).filter(item => item !== fn))
  }
  emit(name: string, event: Record<string, unknown> = {}) {
    const value = { preventDefault: vi.fn(), stopPropagation: vi.fn(), target: this, ...event }
    this.listeners.get(name)?.slice().forEach(fn => fn(value))
    return value
  }
  appendChild(node: FrameElement) { this.children.push(node); return node }
  setPointerCapture() {}
  querySelectorAll(): FrameElement[] { return [] }
  querySelector() { return null }
  focus() {}
}

export function frameHarness(html: string) {
  class LocalElement extends FrameElement {
    override setAttribute(key: string, value: string) { super.setAttribute(key, value) }
    override appendChild(node: FrameElement) { return super.appendChild(node) }
  }
  const elements = new Map<string, FrameElement>()
  for (const [, id] of html.matchAll(/id="([^"]+)"/g)) elements.set(id!, new LocalElement())
  const keys = [...html.matchAll(/<button[^>]*data-emulator-key="([^"]+)"[^>]*>/g)].map(([, key]) => {
    const button = new FrameElement()
    button.setAttribute('data-emulator-key', key!)
    return button
  })
  const document = new FrameElement() as FrameElement & Record<string, any>
  const head = new FrameElement()
  document.head = head
  document.documentElement = new FrameElement()
  document.getElementById = (id: string) => elements.get(id) ?? null
  document.querySelectorAll = () => keys
  document.createElement = (tag: string) => Object.assign(new FrameElement(), { tagName: tag.toUpperCase() })
  const parent = { postMessage: vi.fn() }
  const global = new FrameElement()
  const nativeFetch = vi.fn(async () => new Response('native fetch'))
  class XMLHttpRequest { open() {} }
  let serial = 0
  const context = createContext({
    parent, ArrayBuffer, Uint8Array, TextDecoder, TextEncoder, Blob, Response, Request, DecompressionStream,
    URL: class extends URL { static override createObjectURL() { return `blob:https://fizz.test/${++serial}` } },
    Element: LocalElement, Node: LocalElement, XMLHttpRequest, document,
    origin: 'https://fizz.test', location: { origin: 'null' },
    addEventListener: global.addEventListener.bind(global), removeEventListener: global.removeEventListener.bind(global),
    setInterval: vi.fn(() => 1), clearInterval: vi.fn(), setTimeout, clearTimeout, fetch: nativeFetch,
    focus: vi.fn(), KeyboardEvent: class { constructor(public type: string, public init: unknown) {} }
  })
  context.window = context
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(script!).runInContext(context)
  const boot = (files: Record<string, unknown>, extra: Record<string, unknown> = {}) => global.emit('message', {
    source: parent, origin: 'https://fizz.test', data: {
      source: 'multi-emulator-parent', type: 'boot', rom: new ArrayBuffer(1), files, name: 'game.zip', ...extra
    }
  })
  return { context, document, elements, keys, head, parent, nativeFetch, global, boot }
}

/** 等待本地 gzip 解压 Promise；不依赖墙钟长延时。 */
export async function until(check: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('mock iframe did not reach expected state')
}
