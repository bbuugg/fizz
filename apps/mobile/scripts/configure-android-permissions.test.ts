// 防止重建 android/ 平台后，视频会议所需的相机/麦克风权限从 AndroidManifest.xml 丢失。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn()
}))

const templateManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="Fizz" />
    <!-- Permissions -->
    <uses-permission android:name="android.permission.INTERNET" />
</manifest>
`

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('configure-android-permissions', () => {
  it('模板清单补上相机 / 麦克风运行时权限与可选硬件声明', async () => {
    const { existsSync, readFileSync, writeFileSync } = await import('node:fs')
    vi.mocked(existsSync).mockReturnValue(true)
    vi.mocked(readFileSync).mockReturnValue(templateManifest)
    await import('./configure-android-permissions.mjs')

    const written = vi.mocked(writeFileSync).mock.calls[0]?.[1]
    expect(typeof written).toBe('string')
    const text = String(written)
    expect(text).toContain('<uses-permission android:name="android.permission.CAMERA" />')
    expect(text).toContain('<uses-permission android:name="android.permission.RECORD_AUDIO" />')
    expect(text).toContain('<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />')
    expect(text).toContain('<uses-feature android:name="android.hardware.camera" android:required="false" />')
    expect(text).toContain('<uses-feature android:name="android.hardware.microphone" android:required="false" />')
    expect(text).toContain('<uses-permission android:name="android.permission.INTERNET" />')
    // 仍然是合法闭合的 manifest（只有一份结束标签）
    expect(text.match(/<\/manifest>/g)).toHaveLength(1)
  })

  it('已有权限时幂等不重复写入', async () => {
    const { existsSync, readFileSync, writeFileSync } = await import('node:fs')
    vi.mocked(existsSync).mockReturnValue(true)
    vi.mocked(readFileSync).mockReturnValue(
      templateManifest.replace(
        '</manifest>',
        `    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />
</manifest>`
      )
    )
    await import('./configure-android-permissions.mjs')
    expect(writeFileSync).not.toHaveBeenCalled()
  })

  it('没有 android 平台时跳过', async () => {
    const { existsSync, writeFileSync } = await import('node:fs')
    vi.mocked(existsSync).mockReturnValue(false)
    await import('./configure-android-permissions.mjs')
    expect(writeFileSync).not.toHaveBeenCalled()
  })
})
