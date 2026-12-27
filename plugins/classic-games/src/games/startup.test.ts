// 防止 HTML 拆成原生模块后出现启动接线错误、丢失节点、初始化时泄漏全局等问题。
// 仅 mock DOM / Canvas / WebGL，不是浏览器或玩法验收；帧和计时器不会真正运行。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { games } from '../catalog'
import { loadGame } from './registry'
import type { GameNode, createGameEnvironment } from './runtime'

vi.mock('./three-r128.js', () => ({ default: { WebGLRenderer: class {
  constructor() { throw new Error('WebGL unavailable in node test') }
} } }))

function createMockGame() {
  const ids = new Map<string, MockNode>()
  class MockNode extends EventTarget {
    children: MockNode[] = []
    parentNode: MockNode | null = null
    attributes: Record<string, string> = {}
    dataset: Record<string, string> = {}
    style = Object.assign(Object.create(null), { setProperty: vi.fn(), getPropertyValue: () => '80' })
    clientWidth = 600; clientHeight = 700; offsetWidth = 600; offsetHeight = 700
    width = 600; height = 700; hidden = false; disabled = false; value = ''; checked = false
    textContent = ''; innerText = ''; tagName: string
    private classes = new Set<string>()
    private identifier = ''
    constructor(tag = 'div') { super(); this.tagName = tag.toUpperCase() }
    get id() { return this.identifier }
    set id(value: string) { this.identifier = value; ids.set(value, this) }
    get className() { return [...this.classes].join(' ') }
    set className(value: string) { this.classes = new Set(value.split(/\s+/)) }
    classList = {
      add: (...values: string[]) => values.forEach(value => this.classes.add(value)),
      remove: (...values: string[]) => values.forEach(value => this.classes.delete(value)),
      contains: (value: string) => this.classes.has(value),
      toggle: (value: string, force?: boolean) => {
        const enabled = force ?? !this.classes.has(value)
        if (enabled) this.classes.add(value); else this.classes.delete(value)
        return enabled
      }
    }
    set innerHTML(_value: string) { this.children = [] }
    get innerHTML() { return '' }
    appendChild(child: MockNode) { this.children.push(child); child.parentNode = this; return child }
    append(...children: MockNode[]) { children.forEach(child => this.appendChild(child)) }
    removeChild(child: MockNode) { this.children = this.children.filter(node => node !== child); return child }
    remove() { this.parentNode?.removeChild(this) }
    get parentElement(): MockNode | null { return this.parentNode }
    get firstChild() { return this.children[0] ?? null }
    get lastChild(): MockNode | null { return this.children.at(-1) ?? null }
    get firstElementChild() { return this.firstChild }
    setAttribute(name: string, value: string) {
      this.attributes[name] = value
      if (name === 'id') this.id = value
      if (name === 'class') this.className = value
      if (name === 'value') this.value = value
      if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, char: string) => char.toUpperCase())] = value
    }
    getAttribute(name: string) { return this.attributes[name] ?? null }
    removeAttribute(name: string) { delete this.attributes[name] }
    matches(selector: string) {
      const attributes = [...selector.matchAll(/\[([\w-]+)(?:=["']?([^\]"']+)["']?)?\]/g)]
      if (!attributes.every(([, key, value]) => key! in this.attributes && (value === undefined || this.attributes[key!] === value))) return false
      const simple = selector.replace(/\[[^\]]+\]/g, '')
      if (!simple) return true
      if (simple.startsWith('#')) return this.id === simple.slice(1)
      if (simple.startsWith('.')) return simple.slice(1).split('.').every(value => this.classes.has(value))
      return this.tagName.toLowerCase() === simple
    }
    querySelectorAll(selector: string): MockNode[] {
      const leaf = selector.trim().split(/\s+/).at(-1)!
      return this.children.flatMap(child => [...(child.matches(leaf) ? [child] : []), ...child.querySelectorAll(leaf)])
    }
    querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight, right: this.clientWidth, bottom: this.clientHeight } }
    focus() {}; blur() {}; click() {}; scrollIntoView() {}; setPointerCapture() {}; releasePointerCapture() {}
    getContext() {
      return new Proxy({ canvas: this }, {
        get(target, key) {
          if (key in target) return target[key as keyof typeof target]
          if (key === 'measureText') return (text: string) => ({ width: String(text).length * 8 })
          if (['createLinearGradient', 'createRadialGradient', 'createPattern'].includes(String(key))) return () => ({ addColorStop() {} })
          return () => {}
        },
        set() { return true }
      })
    }
  }
  const body = new MockNode()
  const render = (nodes: GameNode[]) => {
    function build(spec: GameNode, parent: MockNode) {
      if (typeof spec === 'string') return
      const node = new MockNode(spec[0])
      Object.entries(spec[1]).forEach(([key, value]) => node.setAttribute(key, value))
      parent.appendChild(node)
      spec[2].forEach(child => build(child, node))
    }
    nodes.forEach(spec => build(spec, body))
  }
  const window = {
    innerWidth: 600, innerHeight: 700, devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }), addEventListener: vi.fn(), removeEventListener: vi.fn()
  }
  const environment = {
    document: {
      body, documentElement: body, hidden: false,
      getElementById: (id: string) => ids.get(id) ?? null,
      createElement: (tag: string) => new MockNode(tag),
      createTextNode: () => new MockNode(),
      querySelectorAll: body.querySelectorAll.bind(body), querySelector: body.querySelector.bind(body),
      addEventListener: vi.fn(), removeEventListener: vi.fn()
    }, window, performance: { now: () => performance.now() },
    render, installStyles: vi.fn(), installKeyboardBoundary: vi.fn(), own: vi.fn(),
    getComputedStyle: () => ({ getPropertyValue: () => '80' }),
    getGameRect: (node: MockNode) => node.getBoundingClientRect(),
    getGamePoint: (event: Record<string, number>, axis: string) => event[axis],
    requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn(),
    setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(), setInterval: vi.fn(() => 1), clearInterval: vi.fn(),
    confirm: vi.fn().mockResolvedValue(false), alert: vi.fn(),
    ResizeObserver: class { observe() {}; disconnect() {} }
  }
  return { environment: environment as unknown as ReturnType<typeof createGameEnvironment>, ids }
}

describe('native game startup wiring', () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('navigator', { vibrate: vi.fn() })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it.each(games.map(game => ({ id: game.id })))('$id 使用自己的节点和上下文完成同步初始化', async ({ id }) => {
    const { environment, ids } = createMockGame()
    const game = await loadGame(id)
    game.default(environment)
    expect(environment.installStyles).toHaveBeenCalledOnce()
    expect(ids.size).toBeGreaterThan(0)
    if (id === 'island') expect(ids.get('errorFox')!.hidden).toBe(false)
  })
})
