/**
 * 主机密钥指纹纯函数的回归测试：防止指纹格式 / 算法解析被改坏。
 *
 * 指纹格式必须与 `ssh-keygen -lf` 的 `SHA256:<base64 无填充>` 一致 ——
 * 改动格式会让已落库的信任全部失效（用户看到「密钥变更」而连不上）。
 */
import { describe, expect, it } from 'vitest'
import { algorithmOfKey, fingerprintOfKey, formatFingerprint, hostIdentity } from './host-key'

/** 合法的 SSH 公钥 blob：首条 string = "ssh-ed25519"，后面是一小段假 key data */
const ED25519_BLOB = Buffer.concat([
  Buffer.from([0, 0, 0, 11]),
  Buffer.from('ssh-ed25519'),
  Buffer.from([0, 0, 0, 3]),
  Buffer.from('abc')
])

describe('fingerprintOfKey', () => {
  it('对固定 key blob 产出与 ssh-keygen 一致的 SHA256 指纹（无填充）', () => {
    expect(fingerprintOfKey(ED25519_BLOB)).toBe('SHA256:M5GarTXVvmWSS9HqWc7YXD2KtdT3lo+K0c7JiiZoaFQ')
  })

  it('formatFingerprint 与 fingerprintOfKey 同义', () => {
    expect(formatFingerprint(ED25519_BLOB)).toBe(fingerprintOfKey(ED25519_BLOB))
  })

  it('不同 key 产出不同指纹', () => {
    expect(fingerprintOfKey(Buffer.from('other key'))).not.toBe(fingerprintOfKey(ED25519_BLOB))
  })
})

describe('algorithmOfKey', () => {
  it('解析出 SSH wire 首条 string 作为算法名', () => {
    expect(algorithmOfKey(ED25519_BLOB)).toBe('ssh-ed25519')
  })

  it('Blob 过短 / 长度越界 / 非 ASCII 时回落 unknown', () => {
    expect(algorithmOfKey(Buffer.alloc(2))).toBe('unknown')
    expect(algorithmOfKey(Buffer.from([0xff, 0xff, 0xff, 0xff]))).toBe('unknown')
    expect(
      algorithmOfKey(Buffer.concat([Buffer.from([0, 0, 0, 3]), Buffer.from([0xff, 0xfe, 0xfd])]))
    ).toBe('unknown')
  })
})

describe('hostIdentity', () => {
  it('默认端口归一到 22，hostname 小写去空格', () => {
    expect(hostIdentity('Example.COM', undefined)).toBe('example.com:22')
    expect(hostIdentity('  host ', 0)).toBe('host:22')
  })

  it('显式端口与无效端口按规则归一', () => {
    expect(hostIdentity('h', 2222)).toBe('h:2222')
    expect(hostIdentity('h', 99999)).toBe('h:22')
  })
})
