/** Sign the runtime manifest envelope; the APK contains only the public verification key. */
import { createPublicKey, sign, verify } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const abi = process.argv[2] ?? process.env.FIZZ_ANDROID_ABI ?? 'arm64-v8a'
if (!['arm64-v8a', 'x86_64'].includes(abi)) throw new Error('不支持的 Android ABI')
const privateKeyBase64 = process.env.FIZZ_RUNTIME_SIGNING_PRIVATE_KEY_BASE64
if (!privateKeyBase64) throw new Error('缺少 FIZZ_RUNTIME_SIGNING_PRIVATE_KEY_BASE64 GitHub Secret')

const directory = join(root, 'apps/mobile/runtime/out', abi, 'assets/fizz-runtime')
const payload = await readFile(join(directory, 'manifest.json'))
const privateKey = Buffer.from(privateKeyBase64, 'base64').toString('utf8')
const signature = sign('RSA-SHA256', payload, privateKey)
const publicKeyBase64 = process.env.FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64
if (!publicKeyBase64) throw new Error('缺少 FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64')
const publicKey = createPublicKey({ key: Buffer.from(publicKeyBase64, 'base64'), format: 'der', type: 'spki' })
if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails.modulusLength < 2048 || !verify('RSA-SHA256', payload, publicKey, signature)) {
  throw new Error('签名私钥与 APK 验证公钥不匹配，拒绝发布')
}
const envelope = {
  format: 1,
  keyId: 'fizz-runtime-rsa-2026-v1',
  payload: payload.toString('base64'),
  signature: signature.toString('base64')
}
const release = join(root, 'apps/mobile/runtime/release', abi)
await mkdir(release, { recursive: true })
for (const part of ['system', 'engine']) {
  await copyFile(join(directory, `${part}.tgz`), join(release, `fizz-runtime-${abi}-${part}.tgz`))
}
await writeFile(join(release, `fizz-runtime-${abi}-manifest.json`), `${JSON.stringify(envelope)}\n`)
console.log(`[mobile] 已签名 ${abi} 本机运行时清单`)
