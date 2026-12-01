/** 防回归：Linux 打包不能从 scoped 包名生成非法的 AppImage 路径，桌面入口须与窗口标识一致。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LinuxPackager, type Packager } from 'app-builder-lib'
import { LinuxTargetHelper } from 'app-builder-lib/out/targets/LinuxTargetHelper'
import { validateCriticalPathString } from 'app-builder-lib/out/targets/appimage/appImageUtil'

const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

/** 仅实例化命名与 desktop entry 计算所需的上下文，不构建、不启动进程、不访问网络。 */
function linuxPackager(): LinuxPackager {
  return new LinuxPackager({ metadata: manifest, config: manifest.build } as unknown as Packager)
}

describe('Linux packaging metadata', () => {
  it('使用显式的 fizz 可执行文件名，通过 AppImage 的真实路径校验', () => {
    const packager = linuxPackager()
    expect(() => validateCriticalPathString(packager.executableName, 'executableName')).not.toThrow()
    expect(() => validateCriticalPathString(packager.appInfo.productFilename, 'productFilename')).not.toThrow()
    expect(packager.executableName).toBe('fizz')
  })

  it('desktop 文件名、窗口标识与可执行文件名保持一致', async () => {
    const packager = linuxPackager()
    const helper = new LinuxTargetHelper(packager)
    expect(manifest.desktopName).toBe('fizz.desktop')
    expect(packager.platformSpecificBuildOptions.syncDesktopName).toBe(true)
    expect(helper.getDesktopFileName()).toBe('fizz')
    const entry = await helper.computeDesktopEntry(packager.platformSpecificBuildOptions)
    expect(entry).toContain('\nStartupWMClass=fizz\n')
    expect(entry).toContain('\nIcon=fizz\n')
    expect(entry).toContain('\nExec=/opt/Fizz/fizz %U\n')
  })
})
