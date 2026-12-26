// 防止安卓 rootfs 漏装 bubblewrap，导致 Linux 沙箱探针找不到 bwrap。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

describe('Android runtime system packages', () => {
  it('only bundles server code into the downloadable engine without preinstalling plugin dependencies', () => {
    const dockerfile = readFileSync(new URL('./Dockerfile', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    expect(dockerfile).toContain('npm run build:server')
    expect(dockerfile).not.toContain('plugins:install')
    expect(dockerfile).not.toContain('install-plugin-deps')
  })

  it('installs bubblewrap in the downloadable system image', () => {
    // 归一化换行：Windows 检出是 CRLF，下面按 `\n` 切阶段会一个都匹配不到。
    const dockerfile = readFileSync(new URL('./Dockerfile', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const systemStage = dockerfile.split(/^FROM /m)
      .find((stage) => /^node:24-bookworm-slim(?:@sha256:[a-f0-9]{64})? AS system\n/.test(stage))
    const install = systemStage?.match(/apt-get install\s+-y\s+--no-install-recommends\s+([\s\S]*?)&&/)

    expect(install).toBeTruthy()
    const packages = install![1]!.replace(/\\\r?\n/g, ' ').trim().split(/\s+/)
    expect(packages).toContain('bubblewrap')
    expect(dockerfile).toContain('FROM system AS system-archive')
    expect(dockerfile).toContain('COPY --from=system-archive /out/system.tgz /assets/fizz-runtime/system.tgz')
  })
})
