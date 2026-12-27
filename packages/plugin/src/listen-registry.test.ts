/**
 * 防回归：底层 `listen` 观测只抓插件上下文里的 TCP 监听（非插件监听不混入），
 * 能跨异步 `await` / `then` 保留归属、在 `'close'` 与查询真值过滤时移除，子进程上报随 owner 清理。
 * 测试全程打桩原型 `listen` 不绑任何真实端口。
 */
import { Server as HttpServer } from 'node:http'
import { Server as NetServer } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseListenArgs, runWithPluginListenOrigin, startChildListenReporter } from './listen-hook'
import {
  clearChildListenOwner,
  handleChildListenEvent,
  installHostListenObserver,
  listPluginListeningServices,
  resetPluginListenRegistryForTest
} from './listen-registry'

const nativeListen = NetServer.prototype.listen
const openServers: NetServer[] = []

function makeFakeServer(http = false): NetServer {
  const s = http ? new HttpServer() : new NetServer()
  Object.defineProperty(s, 'listening', { value: false, configurable: true })
  openServers.push(s)
  return s
}

function simulateListenSuccess(s: NetServer, port: number, address = '0.0.0.0'): void {
  vi.spyOn(s, 'address').mockReturnValue({ address, port, family: 'IPv4' })
  Object.defineProperty(s, 'listening', { value: true, configurable: true })
  s.emit('listening')
}

beforeEach(() => {
  // 用空实现替换原生 listen，observer 包装时捕获到的「原方法」就是这个安全桩
  NetServer.prototype.listen = function (this: NetServer) {
    return this
  } as unknown as typeof NetServer.prototype.listen
})

afterEach(() => {
  resetPluginListenRegistryForTest()
  for (const s of openServers.splice(0)) s.removeAllListeners()
  NetServer.prototype.listen = nativeListen
  vi.restoreAllMocks()
})

describe('parseListenArgs', () => {
  it('支持端口 / 数字字符串 / 选项对象，跳过管道与非法端口', () => {
    expect(parseListenArgs([8787, '0.0.0.0'])).toEqual({ port: 8787, host: '0.0.0.0' })
    expect(parseListenArgs(['8790'])).toEqual({ port: 8790 })
    expect(parseListenArgs([{ port: 0, host: '::1' }])).toEqual({ port: 0, host: '::1' })
    expect(parseListenArgs(['/tmp/test.sock'])).toBeNull()
    expect(parseListenArgs([{ path: '/tmp/test.sock' }])).toBeNull()
    expect(parseListenArgs([-1])).toBeNull()
    expect(parseListenArgs([70000])).toBeNull()
  })
})

describe('插件监听底层观测', () => {
  it('只记录 ALS 插件来源内的 listen，跨异步 await 仍归属正确，关闭或 server.listening=false 后不显示', async () => {
    installHostListenObserver()
    // 宿主自己的 listen（无 ALS 来源）不应出现在插件列表
    const hostServer = makeFakeServer()
    hostServer.listen(7801)
    simulateListenSuccess(hostServer, 7801)

    const pluginServer = makeFakeServer(true)
    await runWithPluginListenOrigin({ pluginId: 'meet', pluginName: '视频会议' }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      // 模拟 meet 的 startEmbeddedSignalingServer 在 Promise 回调里 listen(0) 随机端口
      pluginServer.listen(0, '0.0.0.0')
    })
    // 尚未触发 listening 前 server.listening=false，不展示
    expect(listPluginListeningServices()).toEqual([])

    simulateListenSuccess(pluginServer, 45123)
    const list = listPluginListeningServices()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      pluginId: 'meet',
      pluginName: '视频会议',
      runtime: 'host',
      kind: 'http',
      host: '0.0.0.0',
      port: 45123
    })

    // close 后自动摘除
    Object.defineProperty(pluginServer, 'listening', { value: false, configurable: true })
    pluginServer.emit('close')
    expect(listPluginListeningServices()).toEqual([])
  })

  it('同一插件多个端口分别列出；非 HTTP Server 标为 tcp', () => {
    installHostListenObserver()
    const tcp = makeFakeServer(false)
    runWithPluginListenOrigin({ pluginId: 'p1', pluginName: 'P1' }, () => {
      tcp.listen(9200, '127.0.0.1')
    })
    simulateListenSuccess(tcp, 9200, '127.0.0.1')
    const list = listPluginListeningServices()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'tcp', port: 9200, host: '127.0.0.1', runtime: 'host' })
  })

  it('子进程上报合并进同一列表，close 事件与 owner 清理都能移除', () => {
    const sent: Array<{ kind: string; data: unknown }> = []
    const stopReporter = startChildListenReporter((data) => sent.push({ kind: 'listen-socket', data }))
    const childServer = makeFakeServer()
    childServer.listen(8899)
    simulateListenSuccess(childServer, 8899)
    const openMsg = sent.find((m) => (m.data as { phase: string }).phase === 'open')!
    handleChildListenEvent('owner-a', 'speech-x', '隔离插件', openMsg.data)
    expect(listPluginListeningServices()).toHaveLength(1)
    expect(listPluginListeningServices()[0]).toMatchObject({
      pluginId: 'speech-x',
      pluginName: '隔离插件',
      runtime: 'process',
      port: 8899
    })

    // close 事件移除
    childServer.emit('close')
    const afterClose = sent.find((m) => (m.data as { phase: string }).phase === 'close')!
    handleChildListenEvent('owner-a', 'speech-x', '隔离插件', afterClose.data)
    expect(listPluginListeningServices()).toEqual([])

    // 重开后 owner 清理一次性清空
    handleChildListenEvent('owner-a', 'speech-x', '隔离插件', openMsg.data)
    expect(listPluginListeningServices()).toHaveLength(1)
    clearChildListenOwner('owner-a')
    expect(listPluginListeningServices()).toEqual([])
    stopReporter()
  })
})
