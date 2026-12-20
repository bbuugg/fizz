// 防止锁定单架构 digest、误把证明清单当镜像，或让构建与实际 rootfs 的 Node 版本错位。
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { refreshNodeImages } from './version-images.mjs'

const dockerfile = `# syntax=docker/dockerfile:1
FROM node:24-bookworm AS engine-build
FROM node:24-bookworm-slim AS system
FROM --platform=$BUILDPLATFORM node:24-bookworm AS launcher
FROM system AS engine-archive
`

function registry({ missing = false, skew = false, corrupt = false, wrongArch = false } = {}) {
  const responses = new Map<string, string>()
  const store = (key: string, content: unknown) => {
    const body = JSON.stringify(content)
    const digest = `sha256:${createHash('sha256').update(body).digest('hex')}`
    responses.set(`${key}/${digest}`, body)
    return digest
  }
  const indices = ['24-bookworm', '24-bookworm-slim'].map((tag) => {
    const manifests = (missing ? ['amd64'] : ['amd64', 'arm64']).map((arch) => {
      const node = skew && arch === 'arm64' && tag.endsWith('slim') ? '24.6.0' : '24.5.1'
      const config = store('blobs', { architecture: wrongArch ? 'arm' : arch, os: 'linux', config: { Env: [`NODE_VERSION=${node}`] }, tag })
      const digest = store('manifests', { config: { digest: config } })
      return { platform: { os: 'linux', architecture: arch, variant: arch === 'arm64' ? 'v8' : undefined }, digest }
    })
    const index = { manifests: [...manifests, { platform: { os: 'unknown', architecture: 'unknown' } }] }
    responses.set(`manifests/${tag}`, JSON.stringify(index))
    return store('manifests', index)
  })
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith('https://auth.docker.io/')) return Response.json({ token: 'fixture' })
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer fixture')
    const key = url.split('/library/node/')[1]!
    if (!responses.has(key)) throw new Error(`unexpected request ${url}`)
    return new Response(corrupt && key.startsWith('blobs/') ? '{}' : responses.get(key))
  })
  return { fetchImpl, indices }
}

describe('version:set Node image pins', () => {
  it('pins the two multi-arch manifests in all stages, including after a second pass on Windows', async () => {
    const r = registry()
    const { text } = await refreshNodeImages(dockerfile.replaceAll('\n', '\r\n'), r)
    expect(text).toContain(`# version:set Node.js 24.5.1\r\nFROM node:24-bookworm@${r.indices[0]} AS engine-build`)
    expect(text).toContain(`FROM node:24-bookworm-slim@${r.indices[1]} AS system`)
    expect(text).toContain(`FROM --platform=$BUILDPLATFORM node:24-bookworm@${r.indices[0]} AS launcher`)
    expect((await refreshNodeImages(text, r)).text).toBe(text)
  })

  it.each([
    [{ missing: true }, 'linux/arm64'], [{ skew: true }, '版本不一致'],
    [{ corrupt: true }, 'digest 不匹配'], [{ wrongArch: true }, '配置架构不匹配']
  ] as const)('rejects inconsistent image metadata: %o', async (options, reason) => {
    await expect(refreshNodeImages(dockerfile, registry(options))).rejects.toThrow(reason)
  })

  it('refuses an unexpected stage or a mixed Node major before fetching', async () => {
    const r = registry()
    await expect(refreshNodeImages(dockerfile.replace(' AS system', ' AS other'), r)).rejects.toThrow('基础镜像阶段')
    await expect(refreshNodeImages(dockerfile.replace('24-bookworm-slim', '22-bookworm-slim'), r)).rejects.toThrow('主版本')
    expect(r.fetchImpl).not.toHaveBeenCalled()
  })
})
