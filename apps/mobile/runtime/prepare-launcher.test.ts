// 防止 Android 启动器退回已从 Termux 滚动仓库移除的 proot .104，或更新包版本时漏改双架构校验值 / 许可证来源。
// 只检查锁定输入与构建脚本，不下载、不执行 Android 二进制，也不运行 Docker。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const script = readFileSync(new URL('./prepare-launcher.mjs', import.meta.url), 'utf8')

describe('Android launcher pinned inputs', () => {
  it('pins the available proot build with the repository checksums for both architectures', () => {
    expect(script).toContain("['proot', '5.1.107.105', 'p', {")
    expect(script).toContain("aarch64: 'da329490a50b9708d3be17357013cb3cd1c20b84c1849b51d437cb19ea2b1439'")
    expect(script).toContain("x86_64: '34ffe5451db21351365202c4932b0713d668628c34aad4a04046fe2dacc9e388'")
    expect(script).not.toContain('5.1.107.102')
    expect(script).not.toContain('5.1.107.104')
  })

  it('keeps SHA-256 verification before extraction and includes inputs in provenance', () => {
    const verify = script.indexOf("createHash('sha256').update(bytes).digest('hex') !== hashes[termuxArch]")
    const extract = script.indexOf("execFileSync('dpkg-deb'")
    expect(verify).toBeGreaterThan(-1)
    expect(extract).toBeGreaterThan(verify)
    expect(script).toContain('provenance.push({ name, version, url, sha256: hashes[termuxArch] })')
  })

  it('points the license notice at the exact locked proot source version', () => {
    const version = script.match(/\['proot', '([^']+)'/)?.[1]
    expect(version).toBeDefined()
    expect(script).toContain(`PRoot ${version}, GPL-2.0: https://github.com/termux/proot/tree/v${version}`)
  })
})
