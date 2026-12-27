/** 防回归：DOS / Flash 触屏按键必须真正送入运行时，取消手势或切后台不能留下卡住的按键。 */
import { gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { getDosHtml } from './dos-html'
import { getFlashHtml } from './flash-html'
import { FrameElement, frameHarness, until } from './runtime.test-helper'

async function dos() {
  const frame = frameHarness(getDosHtml())
  const key = vi.fn()
  frame.context.Dos = () => ({ ready: (callback: Function) => callback({
    extract: async () => {}, fs: { readdir: () => ['GAME.EXE'], stat: () => ({ mode: 1 }), isDir: () => false }
  }, async () => ({ simulateKeyEvent: key })) })
  frame.boot({ 'js-dos.js': new ArrayBuffer(1), 'wdosbox.js': new ArrayBuffer(1), 'wdosbox.wasm.gz': gzipSync('wasm') })
  await until(() => frame.head.children.length > 0)
  frame.head.children[0]!.onload?.()
  await until(() => frame.parent.postMessage.mock.calls.some(([message]) => message.type === 'started'))
  return { ...frame, key }
}

describe('touch runtime controls', () => {
  it('DOS 支持同时按方向和动作键，手势取消时释放对应按键', async () => {
    const frame = await dos()
    const up = frame.keys.find(button => button.getAttribute('data-emulator-key') === 'ArrowUp')!
    const space = frame.keys.find(button => button.getAttribute('data-emulator-key') === 'Space')!
    expect(up).toBeDefined()
    up.emit('pointerdown', { pointerId: 1, button: 0 })
    space.emit('pointerdown', { pointerId: 2, button: 0 })
    up.emit('pointercancel', { pointerId: 1 })
    space.emit('pointerup', { pointerId: 2 })
    expect(frame.key.mock.calls).toEqual([[38, true], [32, true], [38, false], [32, false]])
  })
  it('窗口失焦时释放全部按键，后续 lostpointercapture 不重复释放', async () => {
    const frame = await dos()
    const key = frame.keys.find(button => button.getAttribute('data-emulator-key') === 'ArrowUp')!
    key.emit('pointerdown', { pointerId: 1, button: 0 })
    frame.global.emit('blur')
    key.emit('lostpointercapture', { pointerId: 1 })
    expect(frame.key.mock.calls).toEqual([[38, true], [38, false]])
  })
  it('虚拟按钮支持键盘激活，并在页面隐藏时释放', async () => {
    const frame = await dos()
    const key = frame.keys.find(button => button.getAttribute('data-emulator-key') === 'Enter')!
    key.emit('keydown', { key: ' ', repeat: false })
    frame.document.hidden = true
    frame.document.emit('visibilitychange')
    expect(frame.key.mock.calls).toEqual([[13, true], [13, false]])
  })
  it('Flash 把触屏方向键派发到播放器，同时禁用 SWF 脚本访问', async () => {
    const frame = frameHarness(getFlashHtml())
    const player = Object.assign(new FrameElement(), { load: vi.fn(async (_config: unknown) => {}), dispatchEvent: vi.fn((_event: unknown) => true) })
    frame.context.RufflePlayer = { newest: () => ({ createPlayer: () => player }) }
    frame.boot({ 'ruffle.js': new ArrayBuffer(1), 'ruffle_web_bg.wasm.gz': gzipSync('wasm') })
    await until(() => frame.head.children.length > 0)
    frame.head.children[0]!.onload?.()
    await until(() => player.load.mock.calls.length > 0)
    const up = frame.keys.find(button => button.getAttribute('data-emulator-key') === 'ArrowUp')!
    up.emit('pointerdown', { pointerId: 1, button: 0 })
    up.emit('pointerup', { pointerId: 1 })
    expect(player.dispatchEvent).toHaveBeenCalledTimes(2)
    expect(player.dispatchEvent.mock.calls[0]![0]).toMatchObject({ type: 'keydown', init: { code: 'ArrowUp', keyCode: 38 } })
    expect(player.dispatchEvent.mock.calls[1]![0]).toMatchObject({ type: 'keyup' })
    expect(player.load).toHaveBeenCalledWith(expect.objectContaining({ allowScriptAccess: false }))
  })
})
