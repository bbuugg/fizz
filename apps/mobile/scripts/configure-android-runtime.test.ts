// 防止 cap sync 再次把 Linux / Node 大包打进 APK，或 APK 下载清单使用未固定的 latest。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'

vi.mock('node:fs', () => ({
  copyFileSync: vi.fn(), createReadStream: vi.fn(), existsSync: vi.fn(), mkdirSync: vi.fn(),
  readFileSync: vi.fn(), statSync: vi.fn(), writeFileSync: vi.fn()
}))
const bytes = Buffer.from('launcher fixture')
const checksum = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
const launcher = Object.fromEntries(['libproot.so', 'libproot-loader.so', 'libtalloc.so', 'libandroid-shmem.so'].map((file) => [file, checksum]))
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubEnv('FIZZ_ANDROID_ABI', 'arm64-v8a')
  vi.stubEnv('FIZZ_RUNTIME_RELEASE_TAG', 'v0.0.48')
  vi.stubEnv('FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64', publicKey.export({ format: 'der', type: 'spki' }).toString('base64'))
  vi.mocked(existsSync).mockReturnValue(true)
  vi.mocked(statSync).mockReturnValue({ size: bytes.length } as ReturnType<typeof statSync>)
  vi.mocked(createReadStream).mockImplementation(() => Readable.from([bytes]) as ReturnType<typeof createReadStream>)
  vi.mocked(readFileSync).mockImplementation((file) => {
    const path = String(file)
    if (path.endsWith('launcher.json')) return JSON.stringify({ format: 1, abi: 'arm64-v8a', appVersion: '0.0.48', launcher })
    if (path.endsWith('package.json')) return '{"version":"0.0.48"}'
    return 'android {}\n'
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('download-only Android runtime configuration', () => {
  it('only includes the launcher and license notices, never archives', async () => {
    await import('./configure-android-runtime.mjs')
    const gradle = vi.mocked(writeFileSync).mock.calls.find(([file]) => String(file).replaceAll('\\', '/').endsWith('app/build.gradle'))!
    expect(String(gradle[1])).toContain("assets.srcDir '../../runtime/out/arm64-v8a/apk-assets'")
    expect(String(gradle[1])).not.toContain("/arm64-v8a/assets'")
    expect(vi.mocked(copyFileSync).mock.calls).toHaveLength(7)
    expect(vi.mocked(copyFileSync).mock.calls.every(([source]) => String(source).replaceAll('\\', '/').includes('/notices/'))).toBe(true)
    expect(vi.mocked(createReadStream).mock.calls.every(([file]) => !String(file).endsWith('.tgz'))).toBe(true)
    expect(mkdirSync).toHaveBeenCalled()
  })

  it('pins the ABI-specific manifest to the APK release and includes only the public key', async () => {
    await import('./configure-android-runtime.mjs')
    const resource = vi.mocked(writeFileSync).mock.calls.find(([file]) => String(file).endsWith('fizz_runtime.xml'))!
    expect(String(resource[1])).toContain('releases/download/v0.0.48/fizz-runtime-arm64-v8a-manifest.json')
    expect(String(resource[1])).toContain('fizz_runtime_signing_public_key')
    expect(String(resource[1])).not.toContain('latest')
  })

  it('requires a verification key instead of installing unsigned runtimes', async () => {
    vi.stubEnv('FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64', '')
    await expect(import('./configure-android-runtime.mjs')).rejects.toThrow('缺少 FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64')
    expect(writeFileSync).not.toHaveBeenCalled()
  })
})
