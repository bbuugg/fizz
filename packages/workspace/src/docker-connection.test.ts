/**
 * 防回归：连接设置的归一化必须「能粘贴、坏数据不抛、形状不完整回落 auto」。
 *
 * 现场最容易踩的两条：
 * - 用户从 docker 文档复制 `unix:///var/run/docker.sock` / `tcp://1.2.3.4:2375` 整串；
 * - 手改数据文件把 `host` 删了，读盘时不能让整个 store 起不来。
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DOCKER_CONNECTION_SETTINGS,
  normalizeDockerConnectionSettings
} from './docker-connection'

describe('normalizeDockerConnectionSettings', () => {
  it('缺字段 / 坏形状 → 自动探测', () => {
    expect(normalizeDockerConnectionSettings(undefined)).toEqual(DEFAULT_DOCKER_CONNECTION_SETTINGS)
    expect(normalizeDockerConnectionSettings({ mode: 'socket' })).toEqual(
      DEFAULT_DOCKER_CONNECTION_SETTINGS
    )
    expect(normalizeDockerConnectionSettings({ mode: 'tcp', host: '  ' })).toEqual(
      DEFAULT_DOCKER_CONNECTION_SETTINGS
    )
    expect(normalizeDockerConnectionSettings({ mode: 'nonsense' })).toEqual(
      DEFAULT_DOCKER_CONNECTION_SETTINGS
    )
  })

  it('socket：允许直接粘贴 unix:// / npipe:// 整串', () => {
    expect(
      normalizeDockerConnectionSettings({ mode: 'socket', socketPath: ' unix:///var/run/docker.sock ' })
    ).toEqual({ ...DEFAULT_DOCKER_CONNECTION_SETTINGS, mode: 'socket', socketPath: '/var/run/docker.sock' })
    expect(
      normalizeDockerConnectionSettings({
        mode: 'socket',
        socketPath: 'npipe:////./pipe/docker_engine'
      }).socketPath
    ).toBe('//./pipe/docker_engine')
  })

  it('tcp：主机框粘贴 tcp://host:port，端口从串里拆出来', () => {
    expect(
      normalizeDockerConnectionSettings({ mode: 'tcp', host: 'tcp://10.0.0.5:5000', port: 2375 })
    ).toEqual({ mode: 'tcp', socketPath: '', host: '10.0.0.5', port: 5000 })
  })

  it('tcp：非法端口回落默认值', () => {
    expect(normalizeDockerConnectionSettings({ mode: 'tcp', host: 'docker.local', port: 70000 }).port).toBe(
      DEFAULT_DOCKER_CONNECTION_SETTINGS.port
    )
    expect(normalizeDockerConnectionSettings({ mode: 'tcp', host: 'docker.local', port: 0 }).port).toBe(
      DEFAULT_DOCKER_CONNECTION_SETTINGS.port
    )
  })
})
