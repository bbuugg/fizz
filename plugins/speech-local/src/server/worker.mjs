/** Native inference child process. A native crash must never take down the Fizz server. */
let speech
let model
let session
let stream
let chunks = []
let options = {}

async function handle(message) {
  switch (message.kind) {
    case 'load': {
      if (session) session.dispose()
      session = null
      stream = null
      model?.dispose()
      speech ??= await import('transcribe-cpp')
      if (process.versions.electron && !process.env.TRANSCRIBE_LIBRARY) {
        try {
          const { join } = await import('node:path')
          const directory = speech.artifactDir().replace(/\.asar([\\/])/g, '.asar.unpacked$1')
          process.env.TRANSCRIBE_LIBRARY = join(directory, process.platform === 'win32' ? 'transcribe.dll' : process.platform === 'darwin' ? 'libtranscribe.dylib' : 'libtranscribe.so')
        } catch {}
      }
      model = await speech.TranscribeModel.load(message.path, { backend: 'auto' })
      return { streaming: model.capabilities.supportsStreaming === true, languages: model.capabilities.languages ?? [] }
    }
    case 'begin': {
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
      chunks = []
      session?.dispose()
      session = null
      stream = null
      return {}
    case 'unload':
      chunks = []
      session?.dispose()
      session = null
      stream = null
      model?.dispose()
      model = null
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
