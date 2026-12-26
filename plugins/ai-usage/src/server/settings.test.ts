/**
 * 防回归：中转站支持手动添加多个（加密 keyvalue 解密后是 JSON 字符串），
 * 同时兼容旧版单中转站配置，避免升级后已填的地址 / Token 直接失效。
 */
import { describe, expect, it } from 'vitest'
import { parseSettings } from './settings'

describe('parseSettings 中转站列表', () => {
  it('合并 relayList 元数据与加密 relayTokens', () => {
    const settings = parseSettings({
      relayList: JSON.stringify([
        { id: 'a', name: '中转站 A', baseUrl: 'https://a.example.com', userId: '12', mode: 'new-api' },
        { id: 'b', name: '中转站 B', baseUrl: 'https://b.example.com', userId: '', mode: 'auto' }
      ]),
      relayTokens: JSON.stringify({ a: 'sk-a', b: 'sk-b' })
    })
    expect(settings.relays).toEqual([
      { id: 'a', name: '中转站 A', baseUrl: 'https://a.example.com', token: 'sk-a', userId: '12', mode: 'new-api' },
      { id: 'b', name: '中转站 B', baseUrl: 'https://b.example.com', token: 'sk-b', userId: '', mode: 'auto' }
    ])
  })

  it('缺少 Token 或地址的条目被忽略', () => {
    const settings = parseSettings({
      relayList: [
        { id: 'a', name: '缺Token', baseUrl: 'https://a.example.com' },
        { id: 'b', name: '缺地址', baseUrl: '', mode: 'one-api' },
        { id: 'c', name: '正常', baseUrl: 'https://c.example.com', userId: '', mode: 'one-api' }
      ],
      relayTokens: { a: '', b: 'sk-b', c: 'sk-c' }
    })
    expect(settings.relays).toEqual([
      { id: 'c', name: '正常', baseUrl: 'https://c.example.com', token: 'sk-c', userId: '', mode: 'one-api' }
    ])
  })

  it('兼容上一版 relays 加密 keyvalue', () => {
    const settings = parseSettings({
      relays: JSON.stringify({
        '中转站 A': 'https://a.example.com | sk-a | 12 | new-api',
        '中转站 B': 'https://b.example.com | sk-b'
      })
    })
    expect(settings.relays).toEqual([
      { id: 'legacy-0', name: '中转站 A', baseUrl: 'https://a.example.com', token: 'sk-a', userId: '12', mode: 'new-api' },
      { id: 'legacy-1', name: '中转站 B', baseUrl: 'https://b.example.com', token: 'sk-b', userId: '', mode: 'auto' }
    ])
  })

  it('兼容旧版单中转站字段', () => {
    const settings = parseSettings({
      relayName: '旧中转站',
      relayBaseUrl: 'https://old.example.com',
      relayToken: 'sk-old',
      relayUserId: '7',
      relayMode: 'openai-billing'
    })
    expect(settings.relays).toEqual([
      {
        id: 'legacy-0',
        name: '旧中转站',
        baseUrl: 'https://old.example.com',
        token: 'sk-old',
        userId: '7',
        mode: 'openai-billing'
      }
    ])
  })
})
