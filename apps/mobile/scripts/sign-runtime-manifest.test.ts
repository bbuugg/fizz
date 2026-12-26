// 防止发布未签名的运行环境，或签名私钥与 APK 公钥不匹配仍上传资产；文件读写均 mock。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync, verify } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'

vi.mock('node:fs/promises', () => ({ copyFile: vi.fn(), mkdir: vi.fn(), readFile: vi.fn(), writeFile: vi.fn() }))

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const privateKey = Buffer.from(keys.privateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64')
const payload = Buffer.from('{"format":1,"abi":"arm64-v8a"}')
const argv = process.argv

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  process.argv = argv.slice(0, 2)
  vi.stubEnv('FIZZ_ANDROID_ABI', 'arm64-v8a')
  vi.stubEnv('FIZZ_RUNTIME_SIGNING_PRIVATE_KEY_BASE64', privateKey)
  vi.stubEnv('FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64', publicKey)
  vi.mocked(readFile).mockResolvedValue(payload)
  vi.mocked(mkdir).mockResolvedValue(undefined)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  process.argv = argv
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('runtime release signing', () => {
  it('signs the exact manifest bytes and exports independently downloadable assets', async () => {
    await import('./sign-runtime-manifest.mjs')
    const [file, contents] = vi.mocked(writeFile).mock.calls[0]!
    expect(String(file).replaceAll('\\', '/')).toMatch(/release\/arm64-v8a\/fizz-runtime-arm64-v8a-manifest.json$/)
    const envelope = JSON.parse(String(contents))
    expect(Buffer.from(envelope.payload, 'base64')).toEqual(payload)
    expect(verify('RSA-SHA256', payload, keys.publicKey, Buffer.from(envelope.signature, 'base64'))).toBe(true)
    expect(String(contents)).not.toContain('PRIVATE KEY')
    for (const part of ['system', 'engine']) {
      expect(copyFile).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`[\\\\/]${part}\\.tgz$`)), expect.stringContaining(`fizz-runtime-arm64-v8a-${part}.tgz`))
    }
  })

  it('rejects a mismatched public key before writing release assets', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
    vi.stubEnv('FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64', other.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'))
    await expect(import('./sign-runtime-manifest.mjs')).rejects.toThrow('不匹配')
    expect(copyFile).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('fails closed when no signing secret is configured', async () => {
    vi.stubEnv('FIZZ_RUNTIME_SIGNING_PRIVATE_KEY_BASE64', '')
    await expect(import('./sign-runtime-manifest.mjs')).rejects.toThrow('缺少')
    expect(writeFile).not.toHaveBeenCalled()
  })
})
