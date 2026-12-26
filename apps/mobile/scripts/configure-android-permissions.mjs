/**
 * 把视频会议（WebRTC getUserMedia）所需的摄像头 / 麦克风权限写入 Android 的 AndroidManifest.xml。
 *
 * 为什么需要这一步：`android/` 是 `cap add android` 的生成物（已 gitignore），模板里只有
 * INTERNET。Capacitor 8 的 `BridgeWebChromeClient.onPermissionRequest` 会把 WebView 的
 * 采集请求映射成 `CAMERA` / `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS` 并申请运行时授权；
 * 但 Android 对 Manifest 里没声明的权限直接判拒绝（连弹窗都没有），且漏掉
 * `MODIFY_AUDIO_SETTINGS` 会让 Capacitor 的「全部已授予」判断失败、连带麦克风一起拒掉。
 * 所以三个权限必须同时写入，重建平台后也要能自动恢复。
 *
 * 挂在 `npm run sync` 与 `build:android` 链上（与版本号写入同一个理由）。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const manifestPath = join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml')

const REQUIRED_PERMISSIONS = [
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS'
]
// 设为非必需：没有摄像头 / 麦克风的设备也能安装，运行时缺失由插件提示降级
const OPTIONAL_FEATURES = ['android.hardware.camera', 'android.hardware.microphone']

if (!existsSync(manifestPath)) {
  console.log('[mobile] 还没有 android/ 平台，跳过相机/麦克风权限写入（先跑 npm run add:android）')
} else {
  let manifest = readFileSync(manifestPath, 'utf8')
  const before = manifest
  const added = []

  const insertBeforeClose = (line) => {
    manifest = manifest.replace(/\s*<\/manifest>\s*$/, `\n    ${line}\n</manifest>\n`)
  }

  for (const permission of REQUIRED_PERMISSIONS) {
    const escaped = permission.replaceAll('.', '\\.')
    if (new RegExp(`<uses-permission[^>]*android:name="${escaped}"`).test(manifest)) continue
    insertBeforeClose(`<uses-permission android:name="${permission}" />`)
    added.push(permission)
  }
  for (const feature of OPTIONAL_FEATURES) {
    const escaped = feature.replaceAll('.', '\\.')
    if (new RegExp(`<uses-feature[^>]*android:name="${escaped}"`).test(manifest)) continue
    insertBeforeClose(`<uses-feature android:name="${feature}" android:required="false" />`)
    added.push(feature)
  }

  if (manifest === before) {
    console.log('[mobile] AndroidManifest 已包含相机/麦克风权限')
  } else {
    writeFileSync(manifestPath, manifest)
    console.log(`[mobile] 已写入 AndroidManifest 相机/麦克风权限：${added.join(', ')}`)
  }
}
