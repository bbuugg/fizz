/** 资产只从官方版本与本机平台派生；拒绝异常 tag，缺少摘要时不伪造校验。 */
import { describe, expect, it } from 'vitest'
import { assetName, compareVersions, parseRelease } from './binary'
describe('FRP release metadata', () => {
  it('maps Windows, Linux and macOS archives', () => {
    expect(assetName('1.2.3', 'win32', 'x64')).toBe('frp_1.2.3_windows_amd64.zip')
    expect(assetName('1.2.3', 'linux', 'arm64')).toBe('frp_1.2.3_linux_arm64.tar.gz')
    expect(assetName('1.2.3', 'darwin', 'x64')).toBe('frp_1.2.3_darwin_amd64.tar.gz')
    expect(assetName('1.2.3', 'unknown', 'x64')).toBeNull()
  })
  it('constructs official URLs rather than trusting arbitrary metadata URLs', () => {
    const digest = 'a'.repeat(64)
    expect(parseRelease({ tag_name: 'v1.2.3', assets: [{ name: 'frp_1.2.3_linux_amd64.tar.gz', digest: `sha256:${digest}`, browser_download_url: 'https://evil.invalid/file' }] }, 'linux', 'x64')).toMatchObject({
      version: '1.2.3', digest, downloadUrl: 'https://github.com/fatedier/frp/releases/download/v1.2.3/frp_1.2.3_linux_amd64.tar.gz'
    })
  })
  it('handles missing assets and missing checksums explicitly', () => {
    expect(parseRelease({ tag_name: 'v1.2.3', assets: [] }, 'linux', 'x64').asset).toBeNull()
    expect(parseRelease({ tag_name: 'v1.2.3', assets: [{ name: 'frp_1.2.3_linux_amd64.tar.gz' }] }, 'linux', 'x64').digest).toBeNull()
    expect(() => parseRelease({ tag_name: '../bad' })).toThrow('无效')
  })
  it('compares numeric version components', () => {
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0)
    expect(compareVersions(null, '0.73.0')).toBeLessThan(0)
    expect(compareVersions('v0.73.0', '0.73.0')).toBe(0)
  })
})
