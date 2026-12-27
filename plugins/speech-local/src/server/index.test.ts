/** 防回归：本地识别只经 speech provider 契约注册，模型与下载源只在插件设置面板管理且默认不随包安装。 */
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
  const dir = stateDir ?? '/tmp/opencode/speech-local-test'
  const context = {
    inject: (deps: string[], install: (services: any) => unknown) => {
      requestedDeps.push(deps)
      return install(
        Object.fromEntries(deps.map((dep) => [dep, dep === 'speech'
          ? { register: (input: unknown) => { registrations.push(input); return vi.fn() }, refresh: vi.fn() }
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
  return { registrations, methods, writes, requestedDeps }
}

describe('speech-local plugin contract', () => {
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

  it('registers an unavailable provider without declaring plugin settings (all managed on the page)', async () => {
    const { registrations, methods, requestedDeps } = createContext()
    expect(requestedDeps).toEqual([['speech', 'rpc', 'storage', 'stream']])
    expect(registrations).toHaveLength(1)
    expect(registrations[0].id).toBe('local')
    expect(registrations[0].configured).toBe(false)
    expect([...methods.keys()]).toEqual(['models.list', 'settings.save', 'models.download', 'models.cancel', 'models.select', 'models.remove'])
  })

  it('exposes download source on the page and saves it to plugin state', async () => {
    const { methods, writes } = createContext()
    const listed = await methods.get('models.list')!({}, {})
    expect(listed.downloadSource).toBe('hf-mirror')
    await methods.get('settings.save')!({ downloadSource: 'huggingface' }, {})
    expect(writes).toEqual([{ file: 'local-speech.json', value: expect.objectContaining({ downloadSource: 'huggingface' }) }])
    await expect(methods.get('settings.save')!({ downloadSource: 'unknown' }, {})).rejects.toThrow('未知的模型下载源')
  })

  it('falls back to legacy plugin settings until the page writes state', async () => {
    const { methods } = createContext({ modelId: 'whisper-medium-q8', downloadSource: 'huggingface' })
    const listed = await methods.get('models.list')!({}, {})
    expect(listed.selectedId).toBe('whisper-medium-q8')
    expect(listed.downloadSource).toBe('huggingface')
  })

  it('取消下载后立即重新下载会真正启动新任务', async () => {
    const { methods } = createContext()
    const fetchMock = vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }))
    vi.stubGlobal('fetch', fetchMock)
    const modelId = 'whisper-medium-q8'
    expect(await methods.get('models.download')!({ modelId }, {})).toEqual({ started: true })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await methods.get('models.cancel')!({ modelId }, {})
    expect(await methods.get('models.download')!({ modelId }, {})).toEqual({ started: true })
    // 旧任务清理完成后新任务真正发起下载
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('并发修改设置与删除模型不会互相覆盖状态', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fizz-speech-local-'))
    const modelId = 'whisper-medium-q8'
    writeFileSync(join(dir, 'local-speech.json'), JSON.stringify({ selectedId: modelId, downloadSource: 'huggingface' }))
    try {
      const { methods } = createContext(undefined, dir)
      await Promise.all([
        methods.get('settings.save')!({ downloadSource: 'hf-mirror' }, {}),
        methods.get('models.remove')!({ modelId }, {})
      ])
      const saved = JSON.parse(readFileSync(join(dir, 'local-speech.json'), 'utf8'))
      expect(saved.downloadSource).toBe('hf-mirror')
      expect(saved.selectedId || '').toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('pins every model by immutable revision, exact size, digest, and license', () => {
    expect(MODELS).toHaveLength(8)
    for (const model of MODELS) {
      expect(model.license).toBeTruthy()
      expect(typeof model.streaming).toBe('boolean')
      if (model.engine === 'sherpa-onnx') {
        expect(model.streaming).toBe(true)
        expect(model.repo).toBeTruthy()
        expect(model.revision).toMatch(/^[a-f0-9]{40}$/)
        expect(model.files.length).toBeGreaterThan(0)
        let total = 0
        for (const file of model.files) {
          expect(file.sha256).toMatch(/^[a-f0-9]{64}$/)
          total += file.bytes
          const mirrored = __internals.downloadUrl(model, 'hf-mirror', file.path)
          expect(mirrored).toBe(`https://hf-mirror.com/${model.repo}/resolve/${model.revision}/${file.path}`)
          expect(mirrored.replace('https://hf-mirror.com', 'https://huggingface.co'))
            .toBe(`https://huggingface.co/${model.repo}/resolve/${model.revision}/${file.path}`)
        }
        expect(model.bytes).toBe(total)
      } else {
        expect(model.url).toMatch(/resolve\/[a-f0-9]{40}\//)
        expect(model.sha256).toMatch(/^[a-f0-9]{64}$/)
        expect(model.bytes).toBeGreaterThan(700_000_000)
        const mirrored = __internals.downloadUrl(model, 'hf-mirror')
        expect(mirrored.startsWith('https://hf-mirror.com/')).toBe(true)
        expect(mirrored.replace('https://hf-mirror.com', 'https://huggingface.co')).toBe(model.url)
      }
    }
    const manifest = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8'))
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    expect(pkg.dependencies['transcribe-cpp']).toBe('0.5.2')
    expect(pkg.dependencies['sherpa-onnx-node']).toBe('2.0.4')
    expect(manifest.client.surfaces).toEqual([{ kind: 'view', id: 'models', placement: 'settings', title: '本地语音模型', order: 0 }])
  })
})
