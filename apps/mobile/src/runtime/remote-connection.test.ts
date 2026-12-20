// 防止不同服务端复用同一个 token，或当前身份失效时删掉其它服务端的身份。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadRemoteConnection, restoreRemoteConnection, saveRemoteConnection } from './remote-connection'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key)
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('remote environment identities', () => {
  it('restores each server identity independently', () => {
    saveRemoteConnection({ serverBase: 'https://a.example', token: 'a' })
    saveRemoteConnection({ serverBase: 'https://b.example', token: 'b' })
    expect(loadRemoteConnection('https://a.example/')).toEqual({ serverBase: 'https://a.example', token: 'a' })
    expect(loadRemoteConnection('https://b.example')).toEqual({ serverBase: 'https://b.example', token: 'b' })
    expect(loadRemoteConnection('https://c.example')).toBeNull()
  })

  it('forgets only the selected server on logout or authentication expiry', () => {
    saveRemoteConnection({ serverBase: 'https://a.example', token: 'a' })
    saveRemoteConnection({ serverBase: 'https://b.example', token: 'b' })
    saveRemoteConnection(null, 'https://a.example')
    expect(loadRemoteConnection('https://a.example')).toBeNull()
    expect(loadRemoteConnection('https://b.example')?.token).toBe('b')
  })

  it('does not redirect a stored identity to a different address', () => {
    localStorage.setItem('fizz.mobile.connection:https%3A%2F%2Fa.example', JSON.stringify({
      serverBase: 'https://b.example', token: 'wrong-server'
    }))
    expect(loadRemoteConnection('https://a.example')).toBeNull()
  })

  it('supports same-origin hosted connections separately', () => {
    saveRemoteConnection({ token: 'hosted' })
    saveRemoteConnection({ serverBase: 'https://a.example', token: 'a' })
    expect(loadRemoteConnection()).toEqual({ token: 'hosted' })
  })

  it('reuses a valid saved identity without logging in again', async () => {
    saveRemoteConnection({ serverBase: 'https://a.example', token: 'a' })
    expect(await restoreRemoteConnection('https://a.example', async () => {})).toEqual({ serverBase: 'https://a.example', token: 'a' })
  })

  it('only forgets an expired identity, not a temporarily unreachable one', async () => {
    saveRemoteConnection({ serverBase: 'https://a.example', token: 'a' })
    await expect(restoreRemoteConnection('https://a.example', async () => { throw new Error('offline') })).rejects.toThrow('offline')
    expect(loadRemoteConnection('https://a.example')?.token).toBe('a')
    expect(await restoreRemoteConnection('https://a.example', async () => { throw Object.assign(new Error('expired'), { status: 401 }) })).toBeNull()
    expect(loadRemoteConnection('https://a.example')).toBeNull()
  })
})
