/** Native inference child process. A native crash must never take down the Fizz server. */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
let sherpa
let tts

function encodeWav(samples, sampleRate) {
  const bytes = Buffer.alloc(44 + samples.length * 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(sampleRate, 24)
  bytes.writeUInt32LE(sampleRate * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i] ?? 0))
    bytes.writeInt16LE(Math.round(value * (value < 0 ? 32768 : 32767)), 44 + i * 2)
  }
  return bytes
}

async function handle(message) {
  switch (message.kind) {
    case 'load': {
      tts = null
      sherpa ??= require('sherpa-onnx-node')
      const dir = String(message.dir ?? '')
      const kind = message.modelKind === 'kokoro' ? 'kokoro' : 'vits'
      const threads = Math.max(1, Math.min(16, Math.round(Number(message.threads) || 2)))
      const tokens = join(dir, String(message.tokensFile ?? 'tokens.txt'))
      const lexicon = (Array.isArray(message.lexiconFiles) ? message.lexiconFiles : [])
        .map((name) => join(dir, String(name)))
        .join(',')
      const ruleFsts = (Array.isArray(message.ruleFsts) ? message.ruleFsts : [])
        .map((name) => join(dir, String(name)))
        .join(',')
      const model = kind === 'kokoro'
        ? {
            kokoro: {
              model: join(dir, String(message.modelFile ?? 'model.onnx')),
              voices: join(dir, String(message.voicesFile ?? 'voices.bin')),
              tokens,
              lexicon
            }
          }
        : {
            vits: {
              model: join(dir, String(message.modelFile ?? 'model.onnx')),
              tokens,
              lexicon
            }
          }
      tts = new sherpa.OfflineTts({
        model: { ...model, numThreads: threads, provider: 'cpu', debug: 0 },
        numThreads: threads,
        provider: 'cpu',
        ruleFsts,
        maxNumSentences: 1
      })
      return { speakers: tts.numSpeakers, sampleRate: tts.sampleRate }
    }
    case 'synthesize': {
      if (!tts) throw new Error('本地模型还没加载')
      const text = String(message.text ?? '').trim()
      if (!text) throw new Error('合成文本不能为空')
      const speakers = Math.max(1, Number(tts.numSpeakers) || 1)
      const sid = Math.max(0, Math.min(speakers - 1, Math.round(Number(message.sid) || 0)))
      const speed = Math.max(0.5, Math.min(2, Number(message.speed) || 1))
      // Electron ≥21 的 V8 memory cage 禁止 external buffer（N-API 外部 ArrayBuffer），
      // 而 sherpa-onnx-node 默认用它返回 samples，会抛「External buffers are not allowed」。
      // 关掉后由 addon 把采样拷进普通 ArrayBuffer，代价只是一次拷贝。
      const audio = tts.generate({
        text,
        enableExternalBuffer: false,
        generationConfig: new sherpa.GenerationConfig({ sid, speed, silenceScale: 0.2 })
      })
      return {
        wav: encodeWav(audio.samples, audio.sampleRate),
        sampleRate: audio.sampleRate,
        durationSec: audio.samples.length / audio.sampleRate,
        sid
      }
    }
    case 'unload':
      tts = null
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
