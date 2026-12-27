/** 防回归：必须按随包运行时的真实输入类型测试启动协议，而不是只匹配 HTML 字符串。 */
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { getDosHtml } from './dos-html'
import { getFlashHtml } from './flash-html'
import { getJ2meHtml } from './j2me-html'
import { frameHarness, until } from './runtime.test-helper'

const script = () => new TextEncoder().encode('// fake runtime').buffer

// 安全接线例外：Node 没有浏览器 CSP 执行器，必须保留禁止远端资源的静态边界检查。
function expectLocalPolicy(html: string) {
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)![1]!
  const directives = new Map(policy.split(';').map(value => {
    const [name, ...sources] = value.trim().split(/\s+/)
    return [name!, sources]
  }))
  expect(directives.get('default-src')).toEqual(["'none'"])
  expect(directives.get('connect-src')).toEqual(['blob:', 'data:'])
  expect(directives.get('script-src')).toEqual(["'unsafe-inline'", "'unsafe-eval'", 'blob:'])
}

describe('runtime iframe boot', () => {
  it('DOS、Flash、J2ME 都拒绝远端网络资源，仅允许本地 Blob 执行', () => {
    expectLocalPolicy(getDosHtml())
    expectLocalPolicy(getFlashHtml())
    expectLocalPolicy(getJ2meHtml())
  })
  it('DOS 拒绝不完整运行时并将失败报告给父窗口', () => {
    const frame = frameHarness(getDosHtml())
    frame.boot({})
    expect(frame.parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }), '*')
  })

  it('Flash 将 Ruffle 的 URL 对象与 Request 请求映射到本地 WASM，不访问网络', async () => {
    const frame = frameHarness(getFlashHtml())
    const wasm = Buffer.from('mock wasm')
    frame.boot({ 'ruffle.js': script(), 'ruffle_web_bg.wasm.gz': gzipSync(wasm) })
    await until(() => frame.head.children.length > 0)
    const response = await frame.context.fetch(new URL('https://ruffle.local/ruffle_web_bg.wasm'))
    expect(Buffer.from(await response.arrayBuffer())).toEqual(wasm)
    const requestResponse = await frame.context.fetch(new Request('https://ruffle.local/ruffle_web_bg.wasm'))
    expect(Buffer.from(await requestResponse.arrayBuffer())).toEqual(wasm)
    expect(frame.nativeFetch).not.toHaveBeenCalled()
  })

  it('J2ME 配置保持单一 JAR 地址，并把该地址映射回原始 ROM Blob', () => {
    const frame = frameHarness(getJ2meHtml())
    frame.boot({ 'bld/main-all.js': script(), 'java/classes.jar': script(), 'js/load-versioned.js': script() })
    const paths = frame.context.javaGameConfig.jars.split(':')
    expect(paths).toHaveLength(1)
    expect(frame.context.__j2meResolveUrl(paths[0])).toMatch(/^blob:https:\/\/fizz.test\//)
    // RMS 使用稳定游戏身份，不能每次启动都按随机 Blob URL 创建新存档。
    const replay = frameHarness(getJ2meHtml())
    replay.boot({ 'bld/main-all.js': script(), 'java/classes.jar': script(), 'js/load-versioned.js': script() })
    expect(replay.context.javaGameConfig.jars).toBe(frame.context.javaGameConfig.jars)
  })

  it('J2ME 启动前隐藏退出与 MIDlet 选择画面', () => {
    const frame = frameHarness(getJ2meHtml())
    expect(frame.elements.get('exit-screen')?.style.display).toBe('none')
    expect(frame.elements.get('midlet-selector-screen')?.style.display).toBe('none')
  })
})
