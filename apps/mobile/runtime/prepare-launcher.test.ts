// 防止 version:set 更新包版本时漏改双架构校验值 / 许可证来源，不把当前版本写死在测试里。
// 只检查锁定输入与构建脚本，不下载、不执行 Android 二进制，也不运行 Docker。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const script = readFileSync(new URL('./prepare-launcher.mjs', import.meta.url), 'utf8')

describe('Android launcher pinned inputs', () => {
  it.each(['proot', 'libtalloc', 'libandroid-shmem'])('pins %s with both architecture hashes', (name) => {
    const pins = [...script.matchAll(/\['([^']+)', '\d+(?:\.\d+)+(?:-\d+)?', '[a-z]+', \{\s*aarch64: '[a-f0-9]{64}',\s*x86_64: '[a-f0-9]{64}'\s*\}\]/g)]
    expect(pins.filter((pin) => pin[1] === name)).toHaveLength(1)
  })

  it('keeps SHA-256 verification before extraction and includes inputs in provenance', () => {
    const verify = script.indexOf("createHash('sha256').update(bytes).digest('hex') !== hashes[termuxArch]")
    const extract = script.indexOf('inspectLauncherPackage(bytes, name, termuxArch)')
    expect(verify).toBeGreaterThan(-1)
    expect(extract).toBeGreaterThan(verify)
    expect(script.indexOf('validateLauncherLibraries(inspected)')).toBeGreaterThan(extract)
    expect(script).toContain('provenance.push({ name, version, url, sha256: hashes[termuxArch] })')
  })

  it('points the license notice at the exact locked proot source version', () => {
    const version = script.match(/\['proot', '([^']+)'/)?.[1]?.split('-')[0]
    expect(version).toBeDefined()
    expect(script).toContain(`PRoot ${version}, GPL-2.0: https://github.com/termux/proot/tree/v${version}`)
  })
})
