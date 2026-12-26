/** 防止同名插件串日志、错误被普通日志冲掉、密钥或未截断的参数进入前端快照。 */
import { describe, expect, it, vi } from 'vitest'
import { Logger } from '@fizz/plugin'
import { clearPluginDiagnostics, createPluginDiagnostics, readPluginDiagnostics } from './plugin-diagnostics'

const make = (id: string) => createPluginDiagnostics(id, {}, [])

describe('插件诊断快照', () => {
  it('派生 logger 按运行实例归属，清空不影响其他实例', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      for (const id of ['a', 'b']) {
        const root = new Logger('同名')
        root.setLocalSink(make(id).log)
        root.extend('child').warn(id)
      }
      expect(readPluginDiagnostics('a').entries.map(e => e.message)).toEqual(['a'])
      clearPluginDiagnostics('a')
      expect(readPluginDiagnostics('a').entries).toHaveLength(0)
      expect(readPluginDiagnostics('b').entries.map(e => e.message)).toEqual(['b'])
    } finally { warn.mockRestore() }
  })

  it('加载、挂载和 RPC 保留原始异常给调用方，快照仅含脱敏消息和耗时', async () => {
    const diag = createPluginDiagnostics('redact', { accounts: { foo: 'hidden-key' } },
      [{ id: 'accounts', type: 'string', title: 'accounts', secret: true }])
    const error = new Error('hidden-key redis://u:private@db:6380 Bearer xyz\napi_key=abc')
    for (const source of ['load', 'mount', 'rpc'] as const) {
      await expect(diag.trace(source, async () => { throw error }, 'list')).rejects.toBe(error)
    }
    diag.log({ level: 'warn', path: 'x', args: [{ password: 'danger' }, 'Cookie: abc', error] })
    const result = readPluginDiagnostics('redact')
    expect(result.lastError).toMatchObject({ source: 'rpc', method: 'list', durationMs: expect.any(Number) })
    expect(result.entries.map(line => line.source)).toEqual(['plugin', 'rpc', 'mount', 'load'])
    expect(JSON.stringify(result)).not.toMatch(/hidden-key|private|xyz|abc|danger|\.test\.ts/)
  })

  it('设置页加密字典在运行时传入的是 JSON 字符串，单独输出某一项也要遮盖', () => {
    const diag = createPluginDiagnostics('json', { accounts: '{"alpha":"single-private-value"}' }, [], ['accounts'])
    diag.log({ path: '', level: 'error', args: ['rejected: single-private-value'] })
    expect(readPluginDiagnostics('json').lastError?.message).toBe('rejected: ***')
  })

  it('限制单行、单插件及全局容量，单独保留最近错误直到清空', () => {
    for (let i = 0; i < 11; i++) {
      const diag = make(`cap${i}`)
      diag.log({ path: 'x:process', level: 'error', args: ['exit'] })
      for (let n = 0; n < 201; n++) diag.log({ path: '', level: 'info', args: [String(n)] })
    }
    expect(readPluginDiagnostics('cap0').entries).toHaveLength(0)
    expect(readPluginDiagnostics('cap0').lastError?.source).toBe('process')
    const recent = readPluginDiagnostics('cap10')
    expect(recent.entries).toHaveLength(200)
    expect(recent.entries[0].message).toBe('200')
    make('cap10').log({ path: '', level: 'info', args: ['x'.repeat(2048)] })
    expect(readPluginDiagnostics('cap10').entries[0].message).toHaveLength(1024)
    clearPluginDiagnostics('cap10')
    expect(readPluginDiagnostics('cap10').lastError).toBeUndefined()
  })
})
