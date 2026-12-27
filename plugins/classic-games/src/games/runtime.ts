import { GameResources } from './resources'
import { GameClock } from './clock'

/** 静态原生节点描述；不包含整页 HTML、内联事件字符串或脚本。 */
export type GameNode = string | [tag: string, attributes: Record<string, string>, children: GameNode[], events?: Record<string, number>]
export interface GameUi {
  confirm(message: string): Promise<boolean>
  error(message: string): void
}
export type GameModule = { default(environment: ReturnType<typeof createGameEnvironment>): void }

/** 所有坐标都相对游戏视口，防止原有 fixed 拖拽层 / 粒子层偏移到宿主页面。 */
export function gameRect(element: Element, viewport: Element): DOMRect {
  const rect = element.getBoundingClientRect()
  const origin = viewport.getBoundingClientRect()
  return DOMRect.fromRect({ x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height })
}

/** 每次挂载独占资源；document / window 是显式的游戏上下文，不是安全沙箱。 */
export function createGameEnvironment(host: HTMLDivElement, ui: GameUi) {
  const resources = new GameResources()
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  const body = document.createElement('div')
  body.className = 'game-root'
  body.tabIndex = -1
  const nativeDocument = document
  const nativeWindow = window
  const clock = new GameClock(nativeWindow)
  resources.own(() => clock.dispose())
  const { requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout, setInterval, clearInterval } = clock
  const gamePerformance = { now: clock.now }
  const lifecycle = new EventTarget()
  let intersecting = true
  let paused = nativeDocument.hidden || host.getClientRects().length === 0
  clock.setPaused(paused)
  const pressed = new Map<string, KeyboardEvent>()
  const controlKeys = new Set<string>()
  const audioEntries = new Map<AudioContext, { resume: boolean; work: Promise<void> }>()
  const listeners: { target: EventTarget; type: string; listener: EventListenerOrEventListenerObject; capture: boolean; remove: () => void }[] = []
  let dragging = false

  function focused(): boolean { return nativeDocument.activeElement === host }
  function inside(event: Event): boolean { return event.composedPath().includes(host) }
  resources.listen(host, 'pointerdown', () => { dragging = true }, true)
  const finishDrag = () => {
    if (dragging) setTimeout(() => { dragging = false }, 0)
  }
  resources.listen(nativeWindow, 'pointerup', finishDrag)
  resources.listen(nativeWindow, 'mouseup', finishDrag)
  resources.listen(nativeWindow, 'pointercancel', finishDrag)
  resources.listen(shadow, 'pointerdown', () => {
    if (!focused()) body.focus({ preventScroll: true })
  })
  function gameKey(key: KeyboardEvent): boolean {
    // 单独 Ctrl 是坦克 2P 的射击键；引擎可声明射击时仍需接收的方向键。
    return !key.metaKey && (!key.ctrlKey || key.key === 'Control' || controlKeys.has(key.code))
  }
  function releasePressed() {
    for (const key of [...pressed.values()]) {
      shadow.dispatchEvent(new KeyboardEvent('keyup', { key: key.key, code: key.code, bubbles: true }))
    }
    pressed.clear()
    dragging = false
  }
  resources.listen(shadow, 'keydown', event => {
    const key = event as KeyboardEvent
    if (!paused && gameKey(key) && key.code) pressed.set(key.code, key)
  }, true)
  resources.listen(shadow, 'keyup', event => { pressed.delete((event as KeyboardEvent).code) }, true)
  resources.listen(nativeWindow, 'blur', releasePressed)
  resources.listen(shadow, 'focusout', () => {
    queueMicrotask(() => {
      if (!resources.active || focused()) return
      releasePressed()
      notify('blur')
    })
  })
  function notify(type: string) {
    for (const item of [...listeners]) {
      if (item.type !== type) continue
      const event = new Event(type)
      if (typeof item.listener === 'function') item.listener.call(gameWindow, event)
      else item.listener.handleEvent(event)
    }
  }
  function syncAudio(audio: AudioContext) {
    const entry = audioEntries.get(audio)!
    entry.work = entry.work.then(async () => {
      if (!resources.active || audio.state === 'closed') return
      if (paused && audio.state === 'running') {
        entry.resume = true
        await audio.suspend()
      } else if (!paused && entry.resume) {
        entry.resume = false
        await audio.resume()
      }
    }).catch(() => { /* 自动恢复可能被浏览器策略拒绝，保持静音，不产生未处理拒绝。 */ })
  }
  function updateVisibility() {
    if (!resources.active) return
    const next = nativeDocument.hidden || !intersecting || host.getClientRects().length === 0
    if (next === paused) return
    paused = next
    clock.setPaused(paused)
    if (paused) { releasePressed(); notify('blur') }
    for (const audio of audioEntries.keys()) syncAudio(audio)
    lifecycle.dispatchEvent(new Event('visibilitychange'))
    if (!paused) notify('resize')
  }
  resources.listen(nativeDocument, 'visibilitychange', updateVisibility)
  if (typeof IntersectionObserver !== 'undefined') {
    const intersection = new IntersectionObserver(entries => {
      if (!resources.active) return
      intersecting = entries[entries.length - 1]?.isIntersecting ?? false
      updateVisibility()
    })
    intersection.observe(host)
    resources.own(() => intersection.disconnect())
  }
  // 游戏键盘事件不向宿主冒泡；Ctrl / Cmd 快捷键仍交给工作台。
  const stopGameKey: EventListener = event => {
    const key = event as KeyboardEvent
    if (gameKey(key)) event.stopPropagation()
  }
  // 在引擎的键盘监听之后登记，保持其默认行为。
  let keyboardBoundaryInstalled = false
  function installKeyboardBoundary(options: { controlKeys?: readonly string[] } = {}) {
    if (keyboardBoundaryInstalled) return
    for (const code of options.controlKeys ?? []) controlKeys.add(code)
    keyboardBoundaryInstalled = true
    resources.listen(shadow, 'keydown', stopGameKey)
    resources.listen(shadow, 'keyup', stopGameKey)
  }

  function addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    if (!listener || !resources.active) return
    const capture = typeof options === 'boolean' ? options : !!options?.capture
    let target: EventTarget = nativeWindow
    if (/^(key|touch|contextmenu|click)/.test(type)) target = shadow
    if (type === 'visibilitychange') target = lifecycle
    if (type === 'fullscreenchange') target = nativeDocument
    if (listeners.some(item => item.target === target && item.type === type && item.listener === listener && item.capture === capture)) return
    const remove = resources.listen(target, type, event => {
      if (paused && type === 'resize') return
      if (/^(key)/.test(type)) {
        const key = event as KeyboardEvent
        if (type === 'keydown' && (paused || !gameKey(key))) return
        const node = event.target as HTMLElement | null
        if (type === 'keydown' && node?.matches?.('input, textarea, select, [contenteditable="true"]')) return
      } else if (/^(mouse|pointer|touch|click|contextmenu)/.test(type) && !inside(event) && !dragging) return
      if (typeof listener === 'function') listener.call(gameWindow, event)
      else listener.handleEvent(event)
    }, options)
    listeners.push({ target, type, listener, capture, remove })
  }
  function removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
    const capture = typeof options === 'boolean' ? options : !!options?.capture
    const index = listeners.findIndex(item => item.type === type && item.listener === listener && item.capture === capture)
    if (index >= 0) listeners.splice(index, 1)[0]!.remove()
  }

  class GameResizeObserver extends ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => { if (resources.active) callback(entries, observer) })
      resources.own(() => this.disconnect())
    }
  }
  class GameFileReader extends FileReader {
    constructor() {
      super()
      const release = resources.own(() => {
        this.onload = this.onerror = this.onloadend = null
        if (this.readyState === FileReader.LOADING) this.abort()
      })
      this.addEventListener('loadend', release, { once: true })
    }
  }
  const AudioConstructor = nativeWindow.AudioContext ?? (class {
    constructor() { throw new Error('Web Audio is unavailable') }
  } as unknown as typeof AudioContext)
  const GameAudioContext = new Proxy(AudioConstructor, {
    construct(Audio, args: ConstructorParameters<typeof AudioContext>) {
      const audio = new Audio(...args)
      audioEntries.set(audio, { resume: false, work: Promise.resolve() })
      resources.own(() => {
        audioEntries.delete(audio)
        if (audio.state !== 'closed') void audio.close().catch(() => {})
      })
      resources.listen(audio, 'statechange', () => syncAudio(audio))
      if (paused) syncAudio(audio)
      return audio
    }
  })
  const gameDocument = {
    body,
    documentElement: body,
    get hidden() { return paused },
    get activeElement() { return shadow.activeElement },
    get fullscreenElement() { return nativeDocument.fullscreenElement },
    exitFullscreen: () => nativeDocument.exitFullscreen(),
    getElementById: (id: string) => shadow.getElementById(id),
    querySelector: (selector: string) => shadow.querySelector(selector),
    querySelectorAll: (selector: string) => shadow.querySelectorAll(selector),
    createElement: nativeDocument.createElement.bind(nativeDocument),
    createTextNode: nativeDocument.createTextNode.bind(nativeDocument),
    elementFromPoint: (x: number, y: number) => {
      const origin = host.getBoundingClientRect()
      return shadow.elementFromPoint(x + origin.left, y + origin.top)
    },
    addEventListener,
    removeEventListener
  }
  const gameWindow = {
    get innerWidth() { return host.clientWidth },
    get innerHeight() { return host.clientHeight },
    get devicePixelRatio() { return nativeWindow.devicePixelRatio },
    performance: gamePerformance,
    AudioContext: GameAudioContext,
    webkitAudioContext: GameAudioContext,
    matchMedia: nativeWindow.matchMedia.bind(nativeWindow),
    addEventListener,
    removeEventListener,
    requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout, setInterval, clearInterval
  }
  const resize = new GameResizeObserver(() => {
    updateVisibility()
    // 不派发宿主 resize；隐藏时不触发画布重建或 render。
    if (!paused) notify('resize')
  })
  resize.observe(host)

  function render(nodes: GameNode[], handlers: ((this: Element, event: Event) => void)[] = []) {
    const append = (parent: Node, spec: GameNode) => {
      if (typeof spec === 'string') { parent.appendChild(nativeDocument.createTextNode(spec)); return }
      const [tag, attributes, children, events] = spec
      const element = tag === 'svg' || parent instanceof SVGElement
        ? nativeDocument.createElementNS('http://www.w3.org/2000/svg', tag)
        : nativeDocument.createElement(tag)
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
      for (const [type, handler] of Object.entries(events ?? {})) {
        element.addEventListener(type, function(event) { if (resources.active) handlers[handler]?.call(element, event) })
      }
      for (const child of children) append(element, child)
      parent.appendChild(element)
    }
    for (const spec of nodes) append(body, spec)
  }
  const gameURL = {
    createObjectURL(blob: Blob) {
      const url = URL.createObjectURL(blob)
      resources.own(() => URL.revokeObjectURL(url))
      return url
    },
    revokeObjectURL: URL.revokeObjectURL.bind(URL)
  }
  function installStyles(css: string) {
    const style = nativeDocument.createElement('style')
    style.textContent = `:host{display:block;height:100%;min-height:0;container-type:size;contain:layout paint style}.game-root{box-sizing:border-box;position:relative;width:100%;height:100%;overflow:auto;overscroll-behavior:contain;isolation:isolate;outline:none}${css}`
    shadow.replaceChildren(style, body)
  }
  function dispose() {
    resources.dispose()
    audioEntries.clear(); pressed.clear(); listeners.length = 0
    shadow.replaceChildren()
  }
  return {
    document: gameDocument, window: gameWindow, performance: gamePerformance,
    requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout, setInterval, clearInterval,
    ResizeObserver: GameResizeObserver, FileReader: GameFileReader, URL: gameURL,
    getComputedStyle: nativeWindow.getComputedStyle.bind(nativeWindow),
    getGameRect: (element: Element) => gameRect(element, host),
    getGamePoint(event: { clientX: number; clientY: number; pageX: number; pageY: number }, axis: 'clientX' | 'clientY' | 'pageX' | 'pageY') {
      const rect = host.getBoundingClientRect()
      return event[axis] - (axis.endsWith('X') ? rect.left : rect.top) - (axis === 'pageX' ? nativeWindow.scrollX : axis === 'pageY' ? nativeWindow.scrollY : 0)
    },
    render, installStyles, installKeyboardBoundary, dispose,
    own: resources.own.bind(resources),
    async confirm(message: string) { return await ui.confirm(message) && resources.active },
    alert: (message: string) => { if (resources.active) ui.error(message) },
    get active() { return resources.active }
  }
}
