/** 诊断接口只允许读取已安装插件；停用后可排错，非法操作不能清空历史。 */
import { expect, it, vi } from 'vitest'
import { createPluginDiagnostics } from '../../../server/plugin-diagnostics'
import { POST } from './route'

vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status })
}))
vi.mock('@/lib/server/plugin-roots', () => ({ discoverServerPlugins: async () => [{ id: 'test', enabled: false }] }))
vi.mock('@fizz/plugin/loader', () => ({ pluginBreaker: { status: () => [{ id: 'test', retryAt: Date.now() + 5000 }] } }))

it('不加载插件，返回当前熔断时间和诊断，显式清空时一起移除最近错误', async () => {
  const send = (action: string, pluginId = 'test') => POST(new Request('http://localhost/', {
    method: 'POST', body: JSON.stringify({ action, pluginId })
  }))
  createPluginDiagnostics('test', {}, []).log({ level: 'error', path: 'x', args: ['failure'] })
  expect((await send('clear', 'other')).status).toBe(404)
  expect((await send('invalid')).status).toBe(400)
  const response = await send('read')
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toMatchObject({ lastError: { message: 'failure' }, retryAt: expect.any(Number) })
  expect(await (await send('clear')).json()).toEqual({ entries: [], retryAt: expect.any(Number) })
})
