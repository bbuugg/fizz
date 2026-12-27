/** 防回归：录音交错、加载中取消及 worker 重启后，旧句柄都不能清理或写入新会话。全程 mock 原生子进程。 */
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MODELS } from './catalog'
import plugin from './index'

const mocks = vi.hoisted(() => ({ fork: vi.fn(), readFileSync: vi.fn(), statSync: vi.fn() }))
vi.mock('node:child_process', () => ({ fork: mocks.fork }))
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  readFileSync: mocks.readFileSync,
  statSync: mocks.statSync
}))

class Worker extends EventEmitter {
  connected = true
  loaded = false
  messages: any[] = []
  sessions = new Map<number, number[]>()
  load: (() => void) | undefined
  holdLoad = false
  holdBegin = false
  begin: (() => void) | undefined
  kill = vi.fn(() => { this.connected = false; return true })
  send(message: any, callback: (error: Error | null) => void) {
    this.messages.push(message)
    callback(null)
    const reply = (result: unknown) => this.emit('message', { id: message.id, ok: true, result })
    queueMicrotask(() => {
      if (message.kind === 'load') {
        this.load = () => { this.loaded = true; reply({}) }
        if (!this.holdLoad) this.load()
        return
      }
      try {
        if (!this.loaded) throw new Error('本地模型还没加载')
        if (message.kind === 'begin') {
          if (!Number.isSafeInteger(message.sessionId)) throw new Error('无效的本地识别会话')
          this.sessions.set(message.sessionId, [])
          this.begin = () => { reply({ streaming: true }) }
          if (!this.holdBegin) this.begin()
        } else if (message.kind === 'reset') {
          this.sessions.delete(message.sessionId)
          reply({})
        } else {
          const pcm = this.sessions.get(message.sessionId)
          if (!pcm) throw new Error('本地识别会话已结束')
          if (message.kind === 'feed') { pcm.push(...message.pcm); reply({ preview: null }) }
          else { this.sessions.delete(message.sessionId); reply({ text: pcm.join(',') }) }
        }
      } catch (error) {
        this.emit('message', { id: message.id, ok: false, error: String(error) })
      }
    })
    return true
  }
}

let children: Worker[]
let dispose: (() => void) | undefined
let holdLoad: boolean
let holdBegin: boolean
beforeEach(() => {
  children = []
  holdLoad = false
  holdBegin = false
  mocks.fork.mockImplementation(() => {
    const worker = new Worker()
    worker.holdLoad = holdLoad
    worker.holdBegin = holdBegin
    children.push(worker)
    return worker
  })
  const model = MODELS.find((item) => item.engine === 'sherpa-onnx')!
  mocks.readFileSync.mockReturnValue(JSON.stringify({ selectedId: model.id }))
  mocks.statSync.mockImplementation((path: string) => ({
    isFile: () => true,
    size: model.engine === 'sherpa-onnx' ? model.files.find((file) => path.endsWith(file.path))?.bytes : model.bytes
  }))
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  vi.useRealTimers()
  vi.clearAllMocks()
})

function setup() {
  let provider: any
  plugin.apply({
    inject: (_deps: string[], install: (services: any) => () => void) => {
      dispose = install({
        speech: { register: (input: unknown) => { provider = input; return vi.fn() }, refresh: vi.fn() },
        storage: { dir: '/tmp/fizz-speech-session-test', resolve: (file: string) => join('/tmp/fizz-speech-session-test', file), writeJson: vi.fn() },
        stream: { emit: vi.fn() },
        rpc: { handle: vi.fn() }
      })
    }
  } as never)
  return {
    open: (controller = new AbortController()) => provider.open({}, { signal: controller.signal, log: vi.fn() }),
    test: () => provider.test()
  }
}

describe('local speech provider sessions', () => {
  it('新旧录音可交错，取消旧录音不影响新录音', async () => {
    const { open } = setup()
    const first = await open()
    const second = await open()
    await first.cancel()
    await second.feed(new Float32Array([2]))
    expect(await second.finish()).toBe('2')
    expect(children).toHaveLength(1)
  })

  it('加载期间取消不会继续创建遗留识别会话，其他等待者仍可使用同一次加载', async () => {
    holdLoad = true
    const { open } = setup()
    const controller = new AbortController()
    const canceled = open(controller)
    const failure = expect(canceled).rejects.toThrow('取消')
    const next = open()
    await vi.waitFor(() => expect(children[0]?.load).toBeTypeOf('function'))
    controller.abort(new Error('录音已取消'))
    children[0]!.load!()
    await failure
    const session = await next
    expect(children[0]!.sessions.size).toBe(1)
    expect(children[0]!.messages.filter((message) => message.kind === 'load')).toHaveLength(1)
    await session.cancel()
  })

  it('旧 worker 的句柄不能把迟到的取消发送给重新加载的新 worker', async () => {
    const { open } = setup()
    const old = await open()
    children[0]!.connected = false
    children[0]!.emit('exit', 1)
    const current = await open()
    await old.cancel()
    expect(children[1]!.messages.some((message) => message.kind === 'reset')).toBe(false)
    await current.feed(new Float32Array([3]))
    expect(await current.finish()).toBe('3')
  })

  it('旧录音收尾时仍有活动录音，不启动会杀掉新录音的空闲卸载计时器', async () => {
    vi.useFakeTimers()
    const { open } = setup()
    const first = await open()
    const second = await open()
    await first.finish()
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(children[0]!.kill).not.toHaveBeenCalled()
    await second.feed(new Float32Array([4]))
    expect(await second.finish()).toBe('4')
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(children[0]!.kill).toHaveBeenCalledOnce()
  })

  it('begin 已创建原生流但还没回包时取消，也会清理这条未交付的流', async () => {
    holdBegin = true
    const { open } = setup()
    const controller = new AbortController()
    const canceled = open(controller)
    const failure = expect(canceled).rejects.toThrow('取消')
    await vi.waitFor(() => expect(children[0]?.begin).toBeTypeOf('function'))
    controller.abort(new Error('录音已取消'))
    children[0]!.begin!()
    await failure
    expect(children[0]!.sessions.size).toBe(0)
  })

  it('abort 与 cancel 重复到达只发送一次 reset，取消后不再发送音频', async () => {
    const { open } = setup()
    const controller = new AbortController()
    const session = await open(controller)
    controller.abort()
    await Promise.all([session.cancel(), session.cancel()])
    expect(children[0]!.messages.filter((message) => message.kind === 'reset')).toHaveLength(1)
    expect(await session.feed(new Float32Array([9]))).toBeNull()
    expect(await session.finish()).toBe('')
    expect(children[0]!.messages.some((message) => message.kind === 'feed')).toBe(false)
  })

})
