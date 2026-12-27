/** Native inference child process. A native crash must never take down the Fizz server. */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
let speech
let sherpa
let engine = null
let model
let recognizer
let session
let stream
let lastText = ''
let chunks = []
let options = {}

function clearSession() {
  chunks = []
  try { session?.dispose() } catch {}
  session = null
  stream = null
  lastText = ''
}

function clearModel() {
  clearSession()
  try { model?.dispose() } catch {}
  model = null
  recognizer = null
  engine = null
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
      if (engine === 'sherpa-onnx') {
        if (!recognizer) throw new Error('本地模型还没加载')
        stream = recognizer.createStream()
        lastText = ''
        if (typeof message.language === 'string' && message.language && message.language !== 'auto') {
          try { stream.setOption('language', message.language) } catch {}
        }
        return { streaming: true }
      }
      if (!model) throw new Error('本地模型还没加载')
      session?.dispose()
      session = model.createSession()
      options = { timestamps: 'none', ...(message.language ? { language: message.language } : {}) }
      stream = model.capabilities.supportsStreaming ? await session.stream(options) : null
      chunks = []
      return { streaming: Boolean(stream) }
    }
    case 'feed': {
      const pcm = message.pcm
      if (!(pcm instanceof Float32Array)) throw new Error('收到无效的 PCM 音频帧')
      if (engine === 'sherpa-onnx') {
        if (!recognizer || !stream) throw new Error('本地模型还没加载')
        stream.acceptWaveform({ samples: pcm, sampleRate: 16000 })
        while (recognizer.isReady(stream)) recognizer.decode(stream)
        const result = recognizer.getResult(stream)
        const text = String(result?.text ?? '').trim()
        if (text === lastText) return { preview: null }
        lastText = text
        return { preview: { committed: '', tentative: text } }
      }
      if (!stream) {
        chunks.push(pcm)
        return { preview: null }
      }
      const update = await stream.feed(pcm)
      if (!update.committedChanged && !update.tentativeChanged) return { preview: null }
      return { preview: { committed: stream.text.committed, tentative: stream.text.tentative } }
    }
    case 'finish': {
      let text = ''
      if (engine === 'sherpa-onnx') {
        if (recognizer && stream) {
          try {
            // 补一小段尾部静音把所有缓冲中的帧推过 chunk 边界，避免最后半句没解码。
            const tailPadding = new Float32Array(16000 * 0.4)
            stream.acceptWaveform({ samples: tailPadding, sampleRate: 16000 })
            stream.inputFinished()
            while (recognizer.isReady(stream)) recognizer.decode(stream)
            const result = recognizer.getResult(stream)
            text = String(result?.text ?? '').trim()
          } finally {
            stream = null
            lastText = ''
          }
        }
        chunks = []
        return { text }
      }
      if (stream) {
        await stream.finalize()
        text = stream.text.full.trim()
      } else if (chunks.length) {
        const length = chunks.reduce((sum, item) => sum + item.length, 0)
        const pcm = new Float32Array(length)
        let offset = 0
        for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length }
        // Keep non-streaming recognition bounded. Five minutes of Float32 PCM is
        // ~1.2 GB; run Whisper-style models in 30-second windows instead of
        // retaining another giant working buffer inside the native library.
        const windowSamples = 30 * 16000
        const results = []
        for (let start = 0; start < pcm.length; start += windowSamples) {
          results.push((await session.run(pcm.subarray(start, Math.min(start + windowSamples, pcm.length)), options)).text)
        }
        text = results.join(' ').trim()
      }
      chunks = []
      session?.dispose()
      session = null
      stream = null
      return { text }
    }
    case 'reset':
      clearSession()
      return {}
    case 'unload':
      clearModel()
      return {}
  }
  throw new Error('未知的本地语音 worker 操作')
}

process.on('message', (message) => {
  void (async () => {
    try {
      const result = await handle(message)
      process.send?.({ id: message.id, ok: true, result })
    } catch (error) {
      process.send?.({ id: message.id, ok: false, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
    }
  })()
})
process.on('disconnect', () => process.exit(0))
