/** 防回归：本地合成只经 tts provider 契约注册，模型与下载源只在插件设置面板管理且默认不随包安装。 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MODELS } from './catalog'
import plugin, { __internals } from './index'

vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(async () => undefined),
  open: vi.fn(async () => ({ write: vi.fn(async () => undefined), close: vi.fn(async () => undefined) })),
  rename: vi.fn(async () => undefined),
  rm: vi.fn(async () => undefined),
  unlink: vi.fn(async () => undefined)
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

function createContext(config?: Record<string, unknown>, stateDir?: string) {
  const registrations: any[] = []
  const methods = new Map<string, (...args: any[]) => any>()
  const writes: Array<{ file: string; value: unknown }> = []
  const requestedDeps: string[][] = []
  const refresh = vi.fn()
  const dir = stateDir ?? '/tmp/opencode/tts-local-test'
  const context = {
    inject: (deps: string[], install: (services: any) => unknown) => {
      requestedDeps.push(deps)
      return install(
        Object.fromEntries(deps.map((dep) => [dep, dep === 'tts'
          ? { register: (input: unknown) => { registrations.push(input); return vi.fn() }, refresh }
          : dep === 'rpc'
            ? { handle: (name: string, handler: (...args: any[]) => any) => methods.set(name, handler) }
            : dep === 'storage'
              ? {
                  dir,
                  resolve: (file: string) => join(dir, file),
                  writeJson: vi.fn(async (file: string, value: unknown) => {
                    writes.push({ file, value })
                    if (stateDir) {
                      await new Promise((resolve) => setTimeout(resolve, 5))
                      writeFileSync(join(stateDir, file), JSON.stringify(value))
                    }
                  })
                }
              : { emit: vi.fn() }]))
      )
    }
  }
  plugin.apply(context as never, config)
  return { registrations, methods, writes, requestedDeps, refresh }
}

describe('tts-local plugin contract', () => {
  it('非 Linux 平台 apply 不调用 process.report.getReport（该调用在 Windows 上同步阻塞主进程数秒）', () => {
    const original = process.platform
    const spy = vi.spyOn(process.report!, 'getReport')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      createContext()
      expect(spy).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(process, 'platform', { value: original, configurable: true })
      spy.mockRestore()
    }
  })

  it('registers an unavailable wav provider; model state is managed on the page, not via RPC-less settings', async () => {
    const { registrations, methods, requestedDeps } = createContext()
    expect(requestedDeps).toEqual([['tts', 'rpc', 'storage', 'stream']])
    expect(registrations).toHaveLength(1)
    expect(registrations[0].id).toBe('local')
    expect(registrations[0].configured).toBe(false)
    expect(registrations[0].capabilities).toEqual({
      streaming: false,
      formats: ['wav'],
      languages: ['zh', 'en'],
      maxTextChars: 1200
    })
    expect([...methods.keys()]).toEqual([
      'models.list',
      'settings.save',
      'voice.save',
      'models.download',
      'models.cancel',
      'models.select',
      'models.remove'
    ])
  })

  it('exposes multiple downloadable models, download source, and per-model voices on the page', async () => {
    const { methods, writes } = createContext()
    const listed = await methods.get('models.list')!({}, {})
    expect(listed.downloadSource).toBe('hf-mirror')
    expect(listed.voice).toBe('')
    expect(listed.models).toHaveLength(4)
    expect(listed.models.map((model: any) => model.id)).toEqual([
      'kokoro-multi-lang-v1_1',
      'vits-melo-tts-zh_en',
      'vits-zh-hf-fanchen-C',
      'sherpa-onnx-vits-zh-ll'
    ])
    for (const model of listed.models) {
      expect(model.installed).toBe(false)
      expect(model.files).toBeUndefined()
      expect(model.voices.length).toBeGreaterThan(0)
      expect(model.voices[0]).toEqual({ id: expect.any(String), label: expect.any(String) })
    }
    await methods.get('settings.save')!({ downloadSource: 'huggingface' }, {})
    expect(writes).toEqual([{ file: 'local-tts.json', value: expect.objectContaining({ downloadSource: 'huggingface' }) }])
    await expect(methods.get('settings.save')!({ downloadSource: 'unknown' }, {})).rejects.toThrow('未知的模型下载源')
    await expect(methods.get('voice.save')!({ voice: 'zf_001' }, {})).rejects.toThrow('请先下载并选择本地模型')
  })

  it('取消下载后立即重新下载会真正启动新任务', async () => {
    const { methods } = createContext()
    const fetchMock = vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }))
    vi.stubGlobal('fetch', fetchMock)
    const modelId = 'vits-melo-tts-zh_en'
    expect(await methods.get('models.download')!({ modelId }, {})).toEqual({ started: true })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await methods.get('models.cancel')!({ modelId }, {})
    expect(await methods.get('models.download')!({ modelId }, {})).toEqual({ started: true })
    // 旧任务清理完成后新任务真正发起下载
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('并发修改设置与删除模型不会互相覆盖状态', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fizz-tts-local-'))
    const modelId = 'vits-melo-tts-zh_en'
    writeFileSync(join(dir, 'local-tts.json'), JSON.stringify({ selectedId: modelId, downloadSource: 'huggingface' }))
    try {
      const { methods } = createContext(undefined, dir)
      await Promise.all([
        methods.get('settings.save')!({ downloadSource: 'hf-mirror' }, {}),
        methods.get('models.remove')!({ modelId }, {})
      ])
      const saved = JSON.parse(readFileSync(join(dir, 'local-tts.json'), 'utf8'))
      expect(saved.downloadSource).toBe('hf-mirror')
      expect(saved.selectedId || '').toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('pins every model file by immutable revision, exact size, digest, and license', () => {
    expect(MODELS).toHaveLength(4)
    for (const model of MODELS) {
      expect(model.revision).toMatch(/^[a-f0-9]{40}$/)
      expect(model.license).toBeTruthy()
      expect(model.bytes).toBe(model.files.reduce((sum, file) => sum + file.bytes, 0))
      expect(['kokoro', 'vits']).toContain(model.kind)
      const filePaths = new Set(model.files.map((file) => file.path))
      expect(filePaths.has(model.modelFile)).toBe(true)
      expect(filePaths.has(model.tokensFile)).toBe(true)
      if (model.voicesFile) expect(filePaths.has(model.voicesFile)).toBe(true)
      for (const file of [...model.lexiconFiles, ...model.ruleFsts]) expect(filePaths.has(file)).toBe(true)
      expect(model.voices.length).toBeGreaterThan(0)
      expect(model.voices.some((voice) => voice.id === model.defaultVoice)).toBe(true)
      for (const file of model.files) {
        expect(file.path).not.toContain('/')
        expect(file.bytes).toBeGreaterThan(0)
        expect(file.sha256).toMatch(/^[a-f0-9]{64}$/)
      }
      const mirrored = __internals.downloadUrl(model, 'hf-mirror', 'model.onnx')
      const canonical = __internals.downloadUrl(model, 'huggingface', 'model.onnx')
      expect(mirrored.startsWith('https://hf-mirror.com/')).toBe(true)
      expect(canonical).toBe(`https://huggingface.co/${model.repo}/resolve/${model.revision}/model.onnx`)
      expect(mirrored.replace('https://hf-mirror.com', 'https://huggingface.co')).toBe(canonical)
    }
    const counts = Object.fromEntries(MODELS.map((model) => [model.id, model.voices.length]))
    expect(counts).toEqual({
      'kokoro-multi-lang-v1_1': 103,
      'vits-melo-tts-zh_en': 1,
      'vits-zh-hf-fanchen-C': 187,
      'sherpa-onnx-vits-zh-ll': 5
    })
  })

  it('resolves per-model voices (Kokoro names and VITS speaker ids) and clamps rate into speed', () => {
    const kokoro = MODELS.find((model) => model.id === 'kokoro-multi-lang-v1_1')!
    const melo = MODELS.find((model) => model.id === 'vits-melo-tts-zh_en')!
    const fanchen = MODELS.find((model) => model.id === 'vits-zh-hf-fanchen-C')!
    expect(__internals.readSettings()).toEqual({ rate: 0 })
    expect(__internals.readSettings({ rate: 200 })).toEqual({ rate: 100 })
    expect(__internals.readSettings({ rate: -999 })).toEqual({ rate: -50 })
    expect(__internals.resolveVoice(kokoro, undefined, undefined)).toBe(3)
    expect(__internals.resolveVoice(kokoro, undefined, 'zm_009')).toBe(58)
    expect(__internals.resolveVoice(kokoro, 'af_maple', 'zm_009')).toBe(0)
    expect(__internals.resolveVoice(fanchen, '42', '5')).toBe(42)
    expect(__internals.resolveVoice(fanchen, 'unknown', '7')).toBe(7)
    expect(__internals.resolveVoice(fanchen, '999', undefined)).toBe(0)
    expect(__internals.resolveSynthesis(kokoro, {}, undefined, { rate: 0 })).toEqual({ sid: 3, speed: 1 })
    expect(__internals.resolveSynthesis(melo, { voice: '0', rate: 50 }, undefined, { rate: 0 })).toEqual({ sid: 0, speed: 1.5 })
    expect(__internals.resolveSynthesis(fanchen, { rate: -100 }, undefined, { rate: 0 })).toEqual({ sid: 0, speed: 0.5 })
  })

  it('worker 显式关闭 external buffer（Electron ≥21 下否则 generate 抛 External buffers are not allowed）', () => {
    const worker = readFileSync(new URL('./worker.mjs', import.meta.url), 'utf8')
    expect(worker).toContain('enableExternalBuffer: false')
  })

  it('declares rate setting and ships the built client bundle', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8'))
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    expect(pkg.dependencies['sherpa-onnx-node']).toBe('2.0.4')
    expect(manifest.runtime).toBe('process')
    expect(manifest.client.surfaces).toEqual([{ kind: 'view', id: 'models', placement: 'settings', title: '本地合成模型', order: 0 }])
    expect(manifest.settings.map((item: any) => item.id)).toEqual(['rate'])
    expect(manifest.settings[0]).toMatchObject({ type: 'number', default: 0, min: -50, max: 100, integer: true })
    expect(readFileSync(new URL('../../client.js', import.meta.url), 'utf8')).toContain('__FIZZ_PLUGIN__("tts-local"')
  })
})
