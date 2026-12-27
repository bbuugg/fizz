/** Native inference child process. A native crash must never take down the Fizz server. */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
let speech
let sherpa
let engine = null
let model
let recognizer
// 模型复用，录音状态不复用：上一段收尾期间允许下一段开始。
const sessions = new Map()

function clearSession(id) {
  const state = sessions.get(id)
  if (!state) return
  sessions.delete(id)
  state.chunks = []
  try { state.session?.dispose() } catch {}
}

function clearModel() {
  for (const id of sessions.keys()) clearSession(id)
  try { model?.dispose() } catch {}
  model = null
  recognizer = null
  engine = null
}

function sessionOf(id) {
  const state = sessions.get(id)
  if (!state) throw new Error('本地识别会话已结束')
  return state
}

async function handle(message) {
  switch (message.kind) {
    case 'load': {
      clearModel()
      if (message.engine === 'sherpa-onnx') {
        sherpa ??= require('sherpa-onnx-node')
        const dir = String(message.dir ?? '')
        const threads = Math.max(1, Math.min(8, Math.round(Number(message.threads) || 2)))
        const tokens = join(dir, String(message.tokensFile ?? 'tokens.txt'))
        const zipformer2Ctc = message.modelKind === 'zipformer2-ctc'
        const modelConfig = {
          ...(zipformer2Ctc
            ? { zipformer2Ctc: { model: join(dir, String(message.modelFile ?? 'model.int8.onnx')) } }
            : {
                transducer: {
                  encoder: join(dir, String(message.encoderFile ?? '')),
                  decoder: join(dir, String(message.decoderFile ?? '')),
                  joiner: join(dir, String(message.joinerFile ?? ''))
                }
              }),
          tokens,
          numThreads: threads,
          provider: 'cpu',
          debug: 0
        }
        recognizer = new sherpa.OnlineRecognizer({
          featConfig: { sampleRate: 16000, featureDim: 80 },
          modelConfig,
          decodingMethod: 'greedy_search',
          maxActivePaths: 4,
          enableEndpoint: false
        })
        engine = 'sherpa-onnx'
        return { streaming: true, languages: [] }
      }
      speech ??= await import('transcribe-cpp')
      if (process.versions.electron && !process.env.TRANSCRIBE_LIBRARY) {
        try {
          const directory = speech.artifactDir().replace(/\.asar([\\/])/g, '.asar.unpacked$1')
          process.env.TRANSCRIBE_LIBRARY = join(directory, process.platform === 'win32' ? 'transcribe.dll' : process.platform === 'darwin' ? 'libtranscribe.dylib' : 'libtranscribe.so')
        } catch {}
      }
      model = await speech.TranscribeModel.load(message.path, { backend: 'auto' })
      engine = 'transcribe-cpp'
      return { streaming: model.capabilities.supportsStreaming === true, languages: model.capabilities.languages ?? [] }
    }
    case 'begin': {
      const id = message.sessionId
      if (!Number.isSafeInteger(id) || id <= 0 || sessions.has(id)) throw new Error('无效的本地识别会话')
      const state = { session: null, stream: null, lastText: '', chunks: [], options: {} }
      if (engine === 'sherpa-onnx') {
        if (!recognizer) throw new Error('本地模型还没加载')
        state.stream = recognizer.createStream()
        if (typeof message.language === 'string' && message.language && message.language !== 'auto') {
          try { state.stream.setOption('language', message.language) } catch {}
        }
      } else {
        if (!model) throw new Error('本地模型还没加载')
        state.session = model.createSession()
        state.options = { timestamps: 'none', ...(message.language ? { language: message.language } : {}) }
        try {
          state.stream = model.capabilities.supportsStreaming ? await state.session.stream(state.options) : null
        } catch (error) {
          try { state.session.dispose() } catch {}
          throw error
        }
      }
      sessions.set(id, state)
      return { streaming: Boolean(state.stream) }
    }
    case 'feed': {
      const state = sessionOf(message.sessionId)
      const { stream } = state
      const pcm = message.pcm
      if (!(pcm instanceof Float32Array)) throw new Error('收到无效的 PCM 音频帧')
      if (engine === 'sherpa-onnx') {
        stream.acceptWaveform({ samples: pcm, sampleRate: 16000 })
        while (recognizer.isReady(stream)) recognizer.decode(stream)
        const result = recognizer.getResult(stream)
        const text = String(result?.text ?? '').trim()
        if (text === state.lastText) return { preview: null }
        state.lastText = text
        return { preview: { committed: '', tentative: text } }
      }
      if (!stream) {
        state.chunks.push(pcm)
        return { preview: null }
      }
      const update = await stream.feed(pcm)
      if (!update.committedChanged && !update.tentativeChanged) return { preview: null }
      return { preview: { committed: stream.text.committed, tentative: stream.text.tentative } }
    }
    case 'finish': {
      const state = sessionOf(message.sessionId)
      const { session, stream, chunks, options } = state
      try {
        let text = ''
        if (engine === 'sherpa-onnx') {
          // 补一小段尾部静音把所有缓冲中的帧推过 chunk 边界，避免最后半句没解码。
          stream.acceptWaveform({ samples: new Float32Array(16000 * 0.4), sampleRate: 16000 })
          stream.inputFinished()
          while (recognizer.isReady(stream)) recognizer.decode(stream)
          text = String(recognizer.getResult(stream)?.text ?? '').trim()
        } else if (stream) {
          await stream.finalize()
          text = stream.text.full.trim()
        } else if (chunks.length) {
          const length = chunks.reduce((sum, item) => sum + item.length, 0)
          const pcm = new Float32Array(length)
          let offset = 0
          for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length }
          // Keep each native non-streaming run bounded to a 30-second window.
          const windowSamples = 30 * 16000
          const results = []
          for (let start = 0; start < pcm.length; start += windowSamples) {
            results.push((await session.run(pcm.subarray(start, Math.min(start + windowSamples, pcm.length)), options)).text)
          }
          text = results.join(' ').trim()
        }
        return { text }
      } finally {
        clearSession(message.sessionId)
      }
    }
    case 'reset':
      clearSession(message.sessionId)
      return {}
    case 'unload':
      clearModel()
      return {}
  }
  throw new Error('未知的本地语音 worker 操作')
}

// 原生 API 操作串行；不同会话只共享模型，不交叉清理各自状态。
let queue = Promise.resolve()
process.on('message', (message) => {
  queue = queue.then(async () => {
    try {
      const result = await handle(message)
      process.send?.({ id: message.id, ok: true, result })
    } catch (error) {
      process.send?.({ id: message.id, ok: false, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
    }
  })
})
process.on('disconnect', () => process.exit(0))
