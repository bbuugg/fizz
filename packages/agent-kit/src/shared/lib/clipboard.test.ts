/**
 * 防回归：非安全上下文（http 自托管）里 `navigator.clipboard` 不存在，
 * 调用方曾直接 `.writeText` 抛 TypeError（消息划选浮层的「复制」）。
 * 这里锁死三条路：Clipboard API → execCommand 退路 → 明确 reject。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clipboardImages, clipboardImageUrls, stripImageAlts, writeClipboard, writeClipboardRich } from './clipboard'

function stubDocument(execResult: boolean) {
  const area = {
    value: '',
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn()
  }
  const execCommand = vi.fn(() => execResult)
  vi.stubGlobal('document', {
    createElement: () => area,
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
    execCommand
  })
  return { area, execCommand }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('writeClipboard', () => {
  it('有 Clipboard API 时优先走 writeText', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await writeClipboard('hello')
    expect(writeText).toHaveBeenCalledWith('hello')
  })

  it('非安全上下文（navigator.clipboard 不存在）退回 execCommand', async () => {
    vi.stubGlobal('navigator', {})
    const { area, execCommand } = stubDocument(true)
    await expect(writeClipboard('你好')).resolves.toBeUndefined()
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(area.value).toBe('你好')
    expect(area.setSelectionRange).toHaveBeenCalledWith(0, 2)
  })

  it('Clipboard API 被拒时也退到 execCommand', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { execCommand } = stubDocument(true)
    await expect(writeClipboard('x')).resolves.toBeUndefined()
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('两条路都不可用时 reject（而不是抛 TypeError）', async () => {
    vi.stubGlobal('navigator', {})
    stubDocument(false)
    await expect(writeClipboard('x')).rejects.toThrow('clipboard unavailable')
  })
})

/**
 * 防回归：复制带图片的消息再粘进输入框，图片不能丢。
 *
 * 剪贴板里图片只存在于 `text/html` 的 `<img src>` 上；这里钉住「挑哪些地址」：
 * 只认自己服务端的附件 / 工作区媒体，外链、data、别的站点一律不碰。
 */
/**
 * 防回归：带图消息的「复制」必须把图一起带出去（只写纯文本就会丢图）。
 *
 * 图只存在于 `text/html` 里，所以这条路要同时写 `text/html` 与 `text/plain`；
 * 富文本写不成的环境退回纯文本，不能让整次复制失败。
 */
describe('writeClipboardRich', () => {
  class FakeClipboardItem {
    constructor(readonly entries: Record<string, Blob>) {}
  }

  it('同时写 text/html 与 text/plain', async () => {
    const write = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)

    await writeClipboardRich({
      text: '看图',
      html: '<p>看图</p><img src="/api/uploads/a.png">',
    })

    expect(write).toHaveBeenCalledTimes(1)
    // 规范要求传 ClipboardItem 数组，不是单个对象 / 字符串字典
    const [items] = write.mock.calls[0] as unknown as [FakeClipboardItem[]]
    const [item] = items
    expect(Object.keys(item!.entries).sort()).toEqual(['text/html', 'text/plain'])
    expect(item!.entries['text/html']!.type).toBe('text/html')
    expect(item!.entries['text/plain']!.type).toBe('text/plain')
  })

  it('富文本写不了时退回纯文本', async () => {
    const write = vi.fn().mockRejectedValue(new Error('denied'))
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { write, writeText } })
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)

    await writeClipboardRich({ text: '看图', html: '<p>看图</p>' })

    expect(writeText).toHaveBeenCalledWith('看图')
  })
})

describe('clipboardImageUrls', () => {  const base = 'http://127.0.0.1:7801/'

  it('打包桌面端的相对媒体地址不丢失，允许本页创建的 blob 图片', () => {
    expect(clipboardImageUrls('<img src="/api/uploads/a.png"><img src="blob:null/local-image">', 'file:///app/renderer/index.html')).toEqual([
      'file:///api/uploads/a.png', 'blob:null/local-image'
    ])
  })

  it('跨源宿主以服务端解析路径，但仍认本页的 blob，拒绝别的站点 blob', () => {
    expect(clipboardImages([
      '<img src="/api/uploads/a.png">',
      '<img src="blob:https://localhost/local-image">',
      '<img src="blob:https://other.example/foreign-image">'
    ].join(''), 'https://server.example/', 'https://localhost/')).toEqual([
      { url: 'https://server.example/api/uploads/a.png', alt: '' },
      { url: 'blob:https://localhost/local-image', alt: '' }
    ])
  })

  it('上传附件与工作区媒体都认，相对 / 绝对地址都解析成完整地址', () => {
    const html = [
      '<p>看图</p>',
      '<img src="/api/uploads/a.png" alt="a">',
      "<img src='http://127.0.0.1:7801/api/workspaces/ws-1/media?path=x%20y.png'>",
    ].join('')
    expect(clipboardImageUrls(html, base)).toEqual([
      'http://127.0.0.1:7801/api/uploads/a.png',
      'http://127.0.0.1:7801/api/workspaces/ws-1/media?path=x%20y.png'
    ])
  })

  it('外链 / data: / 别的站点 / 非图片接口都不认，重复地址只留一次', () => {
    const html = [
      '<img src="https://cdn.example.com/logo.png">',
      '<img src="data:image/png;base64,AAA">',
      '<img src="http://other:7801/api/uploads/a.png">',
      '<img src="/api/files/read?path=x.png">',
      '<img src="/api/uploads/a.png">',
      '<img src="/api/uploads/a.png">'
    ].join('')
    expect(clipboardImageUrls(html, base)).toEqual(['http://127.0.0.1:7801/api/uploads/a.png'])
  })

  it('HTML 实体与空输入都不炸', () => {
    expect(clipboardImageUrls('', base)).toEqual([])
    expect(clipboardImageUrls('<img src="/api/uploads/a.png?x=1&amp;y=2">', base)).toEqual([
      'http://127.0.0.1:7801/api/uploads/a.png?x=1&y=2'
    ])
  })

  it('认出来的图带上 alt（粘贴时要靠它剔掉混进正文的文件名）', () => {
    const html = '<img src="/api/uploads/a.png" alt="app-icon.png"><img src="/api/uploads/b.png">'
    expect(clipboardImages(html, base)).toEqual([
      { url: 'http://127.0.0.1:7801/api/uploads/a.png', alt: 'app-icon.png' },
      { url: 'http://127.0.0.1:7801/api/uploads/b.png', alt: '' }
    ])
  })
})

/**
 * 防回归：鼠标划选一条带图的消息复制，粘进输入框后正文前面多一行文件名。
 *
 * 浏览器把选中的 `<img>` 转成 `text/plain` 时只剩 alt，而附件渲染的 alt 就是文件名；
 * 图已经重新挂成附件，这行文件名是纯噪音。只删「认出会变成附件的那几张图的 alt」，
 * 且只删独占一行的，正文里顺带提到同一个名字不能动。
 */
describe('stripImageAlts', () => {
  it('删掉独占一行的 alt，保留正文', () => {
    expect(stripImageAlts('app-icon.png\n图片里面有啥', ['app-icon.png'])).toBe('图片里面有啥')
  })

  it('删完不留开头的空行（浏览器在图片与段落之间会补空行）', () => {
    expect(stripImageAlts('app-icon.png\n\n图片里面有啥', ['app-icon.png'])).toBe('图片里面有啥')
  })

  it('正文里顺带提到同一个文件名不动', () => {
    const text = '图片 app-icon.png 打不开\n帮我看下'
    expect(stripImageAlts(text, ['app-icon.png'])).toBe(text)
  })

  it('只给图、没给文字时返回空串（调用方据此跳过插入）', () => {
    expect(stripImageAlts('app-icon.png', ['app-icon.png'])).toBe('')
  })

  it('没有 alt 或没有文字都原样返回', () => {
    expect(stripImageAlts('正文', [])).toBe('正文')
    expect(stripImageAlts('正文', [''])).toBe('正文')
    expect(stripImageAlts('', ['a.png'])).toBe('')
  })
})
