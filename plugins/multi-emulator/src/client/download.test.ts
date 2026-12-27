/** 防止导出 ROM 时损坏二进制、修改原文件名/压缩包，或拿到服务端 JSON 而非游戏文件。 */
import { describe, expect, it, vi } from 'vitest'
import { downloadSavedRom } from './download'

describe('downloadSavedRom', () => {
  it('保留包含非文本字节的 NES 文件内容和原文件名', async () => {
    const bytes = Uint8Array.from([0x4e, 0x45, 0x53, 0x1a, 0, 128, 255, 13, 10])
    const save = vi.fn<(blob: Blob, fileName: string) => void>()
    downloadSavedRom({ name: '我的游戏.nes', base64: Buffer.from(bytes).toString('base64') }, save)
    expect(save).toHaveBeenCalledOnce()
    const [blob, name] = save.mock.calls[0]
    expect(name).toBe('我的游戏.nes')
    expect(blob.type).toBe('application/octet-stream')
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes)
  })
  it('直接下载原始 ZIP，不解压或修改为 NES 扩展名', async () => {
    const bytes = Buffer.from([80, 75, 3, 4, 0, 255])
    const save = vi.fn<(blob: Blob, fileName: string) => void>()
    downloadSavedRom({ name: 'homebrew.zip', base64: bytes.toString('base64') }, save)
    expect(save.mock.calls[0][1]).toBe('homebrew.zip')
    expect(Buffer.from(await save.mock.calls[0][0].arrayBuffer())).toEqual(bytes)
  })
  it('拒绝无效数据，不触发空文件下载', () => {
    const save = vi.fn()
    expect(() => downloadSavedRom({ name: 'invalid.nes', base64: 'not valid!' }, save)).toThrow()
    expect(save).not.toHaveBeenCalled()
  })
})
