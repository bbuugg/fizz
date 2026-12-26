/** 防回归：中转站支持手动添加多个（加密 keyvalue 解密后是 JSON 字符串），按 id 合并元数据与 Token。 */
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
})
