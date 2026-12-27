/** 防回归：共享模型不共享识别流，旧录音收尾 / 取消不得清掉新录音的状态或混入其音频。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ streaming: false, dispose: vi.fn() }))

vi.mock('node:module', () => ({
  createRequire: () => () => ({
    OnlineRecognizer: class {
      createStream() {
        return {
          samples: [] as number[],
          acceptWaveform({ samples }: { samples: Float32Array }) { this.samples.push(...samples.filter((value) => value !== 0)) },
          inputFinished() {},
          setOption() {}
        }
      }
      isReady() { return false }
      getResult(stream: { samples: number[] }) { return { text: stream.samples.join(',') } }
    }
  })
}))

vi.mock('transcribe-cpp', () => ({
  TranscribeModel: {
    load: async () => ({
      capabilities: { get supportsStreaming() { return native.streaming } },
      createSession: () => ({
        run: async (pcm: Float32Array, options: { language?: string }) => ({ text: `${options.language}:${[...pcm].join(',')}` }),
        stream: async () => {
          const samples: number[] = []
          return {
            feed: async (pcm: Float32Array) => { samples.push(...pcm); return { tentativeChanged: true } },
            finalize: async () => { if (samples.includes(-1)) throw new Error('mock decode failed') },
            text: { get committed() { return '' }, get tentative() { return samples.join(',') }, get full() { return samples.join(',') } }
          }
        },
        dispose: native.dispose
      }),
      dispose: vi.fn()
    })
  }
}))

let dispatch: (message: unknown) => void
let nextId: number
const replies = new Map<number, { resolve(value: any): void; reject(error: Error): void }>()
const originalSend = Object.getOwnPropertyDescriptor(process, 'send')

beforeEach(async () => {
  vi.resetModules()
  native.streaming = false
  native.dispose.mockClear()
  nextId = 0
  const on = process.on.bind(process)
  vi.spyOn(process, 'on').mockImplementation(((event: string, listener: (...args: any[]) => void) => {
    if (event === 'message') { dispatch = listener; return process }
    if (event === 'disconnect') return process
    return on(event, listener)
  }) as typeof process.on)
  Object.defineProperty(process, 'send', { configurable: true, value: (reply: any) => {
    const pending = replies.get(reply.id)!
    replies.delete(reply.id)
    if (reply.ok) pending.resolve(reply.result)
    else pending.reject(new Error(reply.error))
  } })
  await import('./worker.mjs')
})

afterEach(() => {
  vi.restoreAllMocks()
  if (originalSend) Object.defineProperty(process, 'send', originalSend)
  else delete process.send
  replies.clear()
})

function request(message: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = ++nextId
    replies.set(id, { resolve, reject })
    dispatch({ ...message, id })
  })
}

describe('local speech worker session isolation', () => {
  it('旧 sherpa 会话结束后，新会话仍可接收音频且各自返回自己的文本', async () => {
    await request({ kind: 'load', engine: 'sherpa-onnx' })
    await request({ kind: 'begin', sessionId: 1 })
    await request({ kind: 'feed', sessionId: 1, pcm: new Float32Array([1]) })
    await request({ kind: 'begin', sessionId: 2 })
    await request({ kind: 'feed', sessionId: 2, pcm: new Float32Array([2]) })
    expect(await request({ kind: 'finish', sessionId: 1 })).toEqual({ text: '1' })
    expect(await request({ kind: 'feed', sessionId: 2, pcm: new Float32Array([3]) }))
      .toEqual({ preview: { committed: '', tentative: '2,3' } })
    expect(await request({ kind: 'finish', sessionId: 2 })).toEqual({ text: '2,3' })
  })

  it('旧会话重复取消不会清空新会话，已结束会话不能再写入音频', async () => {
    await request({ kind: 'load', engine: 'sherpa-onnx' })
    await request({ kind: 'begin', sessionId: 1 })
    await request({ kind: 'reset', sessionId: 1 })
    await request({ kind: 'begin', sessionId: 2 })
    await request({ kind: 'reset', sessionId: 1 })
    await expect(request({ kind: 'feed', sessionId: 1, pcm: new Float32Array([9]) })).rejects.toThrow('识别会话已结束')
    await request({ kind: 'feed', sessionId: 2, pcm: new Float32Array([2]) })
    expect(await request({ kind: 'finish', sessionId: 2 })).toEqual({ text: '2' })
  })

  it('非流式模型的音频缓冲、语言选项与原生 session 分别归属各自录音', async () => {
    await request({ kind: 'load', engine: 'transcribe-cpp' })
    await request({ kind: 'begin', sessionId: 1, language: 'zh' })
    await request({ kind: 'feed', sessionId: 1, pcm: new Float32Array([1]) })
    await request({ kind: 'begin', sessionId: 2, language: 'en' })
    await request({ kind: 'feed', sessionId: 2, pcm: new Float32Array([2]) })
    expect(await request({ kind: 'finish', sessionId: 1 })).toEqual({ text: 'zh:1' })
    await request({ kind: 'feed', sessionId: 2, pcm: new Float32Array([3]) })
    expect(await request({ kind: 'finish', sessionId: 2 })).toEqual({ text: 'en:2,3' })
  })

  it('流式 transcribe-cpp 的中间文本与最终文本不会跨录音混淆', async () => {
    native.streaming = true
    await request({ kind: 'load', engine: 'transcribe-cpp' })
    await request({ kind: 'begin', sessionId: 1 })
    await request({ kind: 'feed', sessionId: 1, pcm: new Float32Array([1]) })
    await request({ kind: 'begin', sessionId: 2 })
    expect(await request({ kind: 'feed', sessionId: 2, pcm: new Float32Array([2]) }))
      .toEqual({ preview: { committed: '', tentative: '2' } })
    expect(await request({ kind: 'finish', sessionId: 1 })).toEqual({ text: '1' })
    expect(await request({ kind: 'finish', sessionId: 2 })).toEqual({ text: '2' })
    expect(native.dispose).toHaveBeenCalledTimes(2)
  })

  it('识别失败也会释放该会话的原生资源，不影响另一条流', async () => {
    native.streaming = true
    await request({ kind: 'load', engine: 'transcribe-cpp' })
    await request({ kind: 'begin', sessionId: 1 })
    await request({ kind: 'feed', sessionId: 1, pcm: new Float32Array([-1]) })
    await request({ kind: 'begin', sessionId: 2 })
    await expect(request({ kind: 'finish', sessionId: 1 })).rejects.toThrow('mock decode failed')
    expect(native.dispose).toHaveBeenCalledOnce()
    await expect(request({ kind: 'feed', sessionId: 1, pcm: new Float32Array([9]) })).rejects.toThrow('识别会话已结束')
    await request({ kind: 'feed', sessionId: 2, pcm: new Float32Array([2]) })
    expect(await request({ kind: 'finish', sessionId: 2 })).toEqual({ text: '2' })
  })

})
