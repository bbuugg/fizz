/**
 * 防回归：内嵌 Token 与外部 Token 解耦，本机内嵌地址自动带内嵌密码，远端地址绝不携带内嵌密码。
 */
import { describe, expect, it } from 'vitest'
import {
  isLocalEmbeddedSignalingUrl,
  resolveClientSignalingToken,
  resolveEmbeddedListenToken
} from './listen-auth'

const LOCALS = ['127.0.0.1', '::1', '192.168.1.10']

describe('内嵌信令 Token 规则', () => {
  it('优先使用专用内嵌 Token，留空回退旧 signalingToken', () => {
    expect(resolveEmbeddedListenToken(' new-tok ', 'old-tok')).toBe('new-tok')
    expect(resolveEmbeddedListenToken('   ', 'old-tok')).toBe('old-tok')
    expect(resolveEmbeddedListenToken(undefined, '')).toBe('')
  })

  it('识别本机内嵌地址：回环 / 本机局域网 IP 且端口一致才算本机内嵌', () => {
    expect(isLocalEmbeddedSignalingUrl('ws://127.0.0.1:8787/ws', 8787, '0.0.0.0', LOCALS)).toBe(true)
    expect(isLocalEmbeddedSignalingUrl('ws://localhost:8787/ws', 8787, '0.0.0.0', LOCALS)).toBe(true)
    expect(isLocalEmbeddedSignalingUrl('ws://192.168.1.10:8787/ws', 8787, '0.0.0.0', LOCALS)).toBe(true)
    expect(isLocalEmbeddedSignalingUrl('ws://[::1]:8787/ws', 8787, '0.0.0.0', LOCALS)).toBe(true)
    // 端口不同不算本机内嵌
    expect(isLocalEmbeddedSignalingUrl('ws://127.0.0.1:9999/ws', 8787, '0.0.0.0', LOCALS)).toBe(false)
    // 外部远端主机哪怕端口恰好也是 8787 也不算
    expect(isLocalEmbeddedSignalingUrl('ws://remote.example.com:8787/ws', 8787, '0.0.0.0', LOCALS)).toBe(false)
  })

  it('本机内嵌连接用内嵌 Token；外部连接只用外部 Token；未填外部地址不返回 Token', () => {
    const base = {
      embeddedPort: 8787,
      listenHost: '0.0.0.0',
      localAddresses: LOCALS,
      externalToken: 'ext-secret',
      listenToken: 'embed-secret'
    }
    expect(resolveClientSignalingToken({ ...base, signalingUrl: 'ws://127.0.0.1:8787/ws' })).toBe('embed-secret')
    expect(resolveClientSignalingToken({ ...base, signalingUrl: 'ws://192.168.1.10:8787/ws' })).toBe('embed-secret')
    expect(resolveClientSignalingToken({ ...base, signalingUrl: 'ws://remote.example.com:8787/ws' })).toBe('ext-secret')
    expect(resolveClientSignalingToken({ ...base, signalingUrl: '' })).toBe('')
  })
})
