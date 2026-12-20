// 防止客户端构建重新使用 Node 20 Actions；只检查工作流，不触发 CI、Docker 或发布。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const workflow = readFileSync(new URL('./build.yml', import.meta.url), 'utf8')

describe('Build Clients action runtimes', () => {
  it('uses verified Node 24 action majors in every client job', () => {
    const expected: Record<string, string> = {
      'actions/checkout': 'v6',
      'actions/setup-node': 'v6',
      'actions/setup-java': 'v5',
      'actions/upload-artifact': 'v6',
      'docker/setup-qemu-action': 'v4',
      'docker/setup-buildx-action': 'v4',
      'android-actions/setup-android': 'v4',
      'softprops/action-gh-release': 'v3'
    }
    const uses = [...workflow.matchAll(/^\s+uses:\s+([^@\s]+)@(\S+)/gm)]
    expect(uses.length).toBeGreaterThan(0)
    expect(new Set(uses.map((match) => match[1]))).toEqual(new Set(Object.keys(expected)))
    for (const [, action, version] of uses) {
      expect(version, action).toBe(expected[action!])
    }
  })

  it('keeps the project build Node version separate from the action runtime', () => {
    expect([...workflow.matchAll(/node-version:\s+(\d+)/g)].map((match) => match[1]))
      .toEqual(['22', '22', '22'])
  })

  it('publishes the signed runtime separately and checks that APKs do not embed it', () => {
    expect(workflow).toContain('node apps/mobile/scripts/sign-runtime-manifest.mjs')
    expect(workflow).toContain('FIZZ_RUNTIME_SIGNING_PRIVATE_KEY_BASE64: ${{ secrets.FIZZ_RUNTIME_SIGNING_PRIVATE_KEY_BASE64 }}')
    expect(workflow).toContain('FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64: ${{ secrets.FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64 }}')
    expect(workflow).toContain('apps/mobile/runtime/release/arm64-v8a/*')
    expect(workflow).toContain('Verify runtime is not bundled in APK')
    expect(workflow).toContain('Publish APK and runtime to Release')
  })
})
