/** 防回归：桌面下载不能先 arrayBuffer 再伪装成流；窗口离开时停止拉取，释放未提交的保存会话。 */
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { AGENT_IPC } from './channels'
import { registerAgentTransportIpc } from './transport-ipc'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  fetch: vi.fn(), finish: vi.fn(async (_commit: boolean) => {})
}))
vi.mock('electron', () => ({
  ipcMain: { handle: mock.handlers.set.bind(mock.handlers) },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showSaveDialog: async () => ({ filePath: 'example.bin' }) }
}))
vi.mock('./manager', () => ({ backendManager: { fetch: mock.fetch } }))
vi.mock('./pty', () => ({}))
vi.mock('./external-link', () => ({}))
vi.mock('./download', async original => ({
  ...await original<typeof import('./download')>(),
  createDownload: async () => ({ finish: mock.finish })
}))

registerAgentTransportIpc()
function client(id: number) {
  const sender = Object.assign(new EventEmitter(), { id })
  const invoke = (channel: string, ...args: unknown[]) => mock.handlers.get(channel)!({ sender }, ...args)
  return { sender, invoke }
}

describe('桌面下载 IPC', () => {
  it('只有 read 才拉取数据，两个窗口复用请求名互不干扰，取消和销毁均关闭源流', async () => {
    const cancel = vi.fn(), pull = vi.fn((c: ReadableStreamDefaultController<Uint8Array>) => c.enqueue(Uint8Array.of(42)))
    mock.fetch.mockImplementation(() => {
      const res = new Response(new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 }))
      res.arrayBuffer = vi.fn().mockRejectedValue(new Error('整包读取'))
      return res
    })
    const a = client(1), b = client(2)
    for (const window of [a, b]) {
      expect(await window.invoke(AGENT_IPC.http, { path: '/download', requestId: 'same', streamBody: true })).toMatchObject({ streamed: true })
    }
    expect(pull).not.toHaveBeenCalled()
    await a.invoke(AGENT_IPC.httpCancel, 'same')
    expect(await b.invoke(AGENT_IPC.httpRead, 'same')).toEqual(Uint8Array.of(42))
    expect(pull).toHaveBeenCalledOnce()
    b.sender.emit('destroyed')
    expect(cancel).toHaveBeenCalledTimes(2)
    await expect(b.invoke(AGENT_IPC.httpRead, 'same')).rejects.toThrow()
  })

  it('重载放弃临时文件，不能再提交旧会话', async () => {
    const a = client(3)
    const { id } = await a.invoke(AGENT_IPC.fileAskSavePath, 'example.bin') as { id: string }
    a.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(mock.finish).toHaveBeenCalledWith(false)
    await expect(a.invoke(AGENT_IPC.fileFinishSave, id, true)).rejects.toThrow()
  })
})
