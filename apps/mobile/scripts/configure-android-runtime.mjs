/** android/ 是生成物：在 cap sync 后恢复本机运行时的资源、ABI 与执行权限配置。 */
import { createHash, createPublicKey } from 'node:crypto'
import { createReadStream, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'

const mobile = resolve(import.meta.dirname, '..')
const gradle = join(mobile, 'android/app/build.gradle')
const abi = process.env.FIZZ_ANDROID_ABI ?? 'arm64-v8a'
if (!['arm64-v8a', 'x86_64'].includes(abi)) throw new Error('FIZZ_ANDROID_ABI 只支持 arm64-v8a / x86_64')
if (!existsSync(gradle)) throw new Error('先运行 npm run add:android --workspace @fizz/mobile')
const bundle = join(mobile, 'runtime/out', abi)
const manifestPath = join(bundle, 'launcher.json')
if (!existsSync(manifestPath)) {
  throw new Error(`缺少 ${abi} 启动器，先运行 npm run build:mobile:runtime -- ${abi} --launcher-only`)
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const version = JSON.parse(readFileSync(join(mobile, 'package.json'), 'utf8')).version
if (manifest.format !== 1 || manifest.abi !== abi || manifest.appVersion !== version) {
  throw new Error('运行环境架构或版本与 APK 不匹配，请重新运行 build:mobile:runtime')
}
for (const [path, expected] of [
  ...['libproot.so', 'libproot-loader.so', 'libtalloc.so', 'libandroid-shmem.so']
    .map((file) => [`jniLibs/${abi}/${file}`, manifest.launcher?.[file]])
]) {
  const fullPath = join(bundle, path)
  if (!existsSync(fullPath)) throw new Error(`运行环境缺少 ${path}，请重新构建`)
  if (!expected || expected.bytes !== statSync(fullPath).size) throw new Error(`${path} 清单或大小不符，请重新构建`)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(fullPath)) hash.update(chunk)
  if (hash.digest('hex') !== expected.sha256) throw new Error(`${path} SHA-256 不符，请重新构建`)
}
// 独立的 APK assets 根仅含许可证；绝不能把旁边的 system.tgz / engine.tgz 带入 APK。
const apkAssets = join(bundle, 'apk-assets/fizz-runtime/notices')
mkdirSync(apkAssets, { recursive: true })
for (const file of ['GPL-2.txt', 'GPL-3.txt', 'LGPL-3.txt', 'libandroid-shmem-copyright.txt', 'libtalloc-notice.txt', 'SOURCES.txt', 'termux-inputs.json']) {
  if (!existsSync(join(bundle, 'assets/fizz-runtime/notices', file))) throw new Error(`运行环境缺少许可证或来源说明：${file}`)
  copyFileSync(join(bundle, 'assets/fizz-runtime/notices', file), join(apkAssets, file))
}

const publicKeyBase64 = process.env.FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64
if (!publicKeyBase64) throw new Error('缺少 FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64（X.509 DER 公钥的 base64）')
const publicKey = createPublicKey({ key: Buffer.from(publicKeyBase64, 'base64'), format: 'der', type: 'spki' })
if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails.modulusLength < 2048) {
  throw new Error('运行环境签名公钥必须是至少 2048 位 RSA 密钥')
}
const releaseTag = process.env.FIZZ_RUNTIME_RELEASE_TAG || `v${version}`
const manifestUrl = `https://github.com/bbuugg/fizz/releases/download/${encodeURIComponent(releaseTag)}/fizz-runtime-${abi}-manifest.json`
const resources = join(mobile, 'android/app/src/main/res/values')
mkdirSync(resources, { recursive: true })
writeFileSync(join(resources, 'fizz_runtime.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="fizz_runtime_manifest_url" translatable="false" formatted="false">${manifestUrl}</string>
    <string name="fizz_runtime_signing_public_key" translatable="false">${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}</string>
</resources>
`)

function replaceBlock(path, marker, block) {
  const original = readFileSync(path, 'utf8')
  const stripped = original.replace(new RegExp(`\\n?// >>> ${marker}[\\s\\S]*?// <<< ${marker}\\n?`), '\n').trimEnd()
  const next = `${stripped}\n\n// >>> ${marker}\n${block}\n// <<< ${marker}\n`
  if (next !== original) writeFileSync(path, next)
}

// Android 10 的私有目录 exec 限制按 targetSdk 生效。与 dsh-Go 一样，这是侧载 APK。
replaceBlock(join(mobile, 'android/variables.gradle'), 'fizz-runtime-sdk', `ext {
    minSdkVersion = 26
    targetSdkVersion = 28
}`)
replaceBlock(gradle, 'fizz-local-runtime', `android {
    defaultConfig {
        minSdkVersion 26
        targetSdkVersion 28
        ndk { abiFilters.clear(); abiFilters.add('${abi}') }
    }
    sourceSets.main {
        assets.srcDir '../../runtime/out/${abi}/apk-assets'
        jniLibs.srcDir '../../runtime/out/${abi}/jniLibs'
    }
    packagingOptions.jniLibs {
        useLegacyPackaging = true
        keepDebugSymbols += ['**/libproot.so', '**/libproot-loader.so', '**/libtalloc.so', '**/libandroid-shmem.so']
    }
    lint { disable += ['ExpiredTargetSdkVersion'] }
}`)
console.log(`[mobile] APK 已接入启动器与公钥；Linux / Node / Fizz 将从 GitHub 下载（${abi}）`)
