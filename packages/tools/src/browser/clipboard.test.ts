/** 防回归：页面注入脚本覆盖 clipboard.writeText / execCommand('copy') 并回报绑定；非法载荷被丢弃。 */
import { runInNewContext, Script } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { CLIPBOARD_INIT_SCRIPT, CLIPBOARD_MAX_CHARS, clipboardPayloadOf } from './clipboard'

describe('剪贴板注入脚本', () => {
  it('语法合法且覆盖 navigator.clipboard.writeText 与 execCommand("copy")', async () => {
    new Script(CLIPBOARD_INIT_SCRIPT)
    const reports: unknown[] = []
    const writeText = vi.fn(async (_text: string) => undefined)
    const execCommand = vi.fn((_command: string) => true)
    class Clipboard {
      writeText(text: string) {
        return writeText(text)
      }
      write() {
        return Promise.resolve()
      }
    }
    class Document {
      activeElement = {
        tagName: 'TEXTAREA',
        type: 'text',
        value: 'hello world',
        selectionStart: 0,
        selectionEnd: 5
      }
      execCommand(command: string) {
        return execCommand(command)
      }
    }
    const sandbox: Record<string, any> = {
      window: null,
      navigator: { clipboard: new Clipboard() },
      Clipboard,
      Document,
      Promise,
      __fizzClipboardWrite: (payload: unknown) => reports.push(payload)
    }
    sandbox.window = sandbox
    sandbox.document = new Document()
    runInNewContext(CLIPBOARD_INIT_SCRIPT, sandbox)

    await sandbox.navigator.clipboard.writeText('hello')
    expect(writeText).toHaveBeenCalledWith('hello')
    expect(reports).toEqual([{ text: 'hello' }])

    expect(sandbox.document.execCommand('copy')).toBe(true)
    expect(reports).toEqual([{ text: 'hello' }, { text: 'hello' }])
    expect(sandbox.document.execCommand('cut')).toBe(true)
    expect(reports).toHaveLength(3)
  })

  it('原实现拒绝时仍回报并吞掉错误，不让页面显示复制失败', async () => {
    const reports: unknown[] = []
    const writeText = vi.fn(async (_text: string) => {
      throw new Error('NotAllowedError')
    })
    class Clipboard {
      writeText(text: string) {
        return writeText(text)
      }
      write() {
        return Promise.resolve()
      }
    }
    const sandbox: Record<string, any> = {
      window: null,
      navigator: { clipboard: new Clipboard() },
      Clipboard,
      Promise,
      __fizzClipboardWrite: (payload: unknown) => reports.push(payload)
    }
    sandbox.window = sandbox
    runInNewContext(CLIPBOARD_INIT_SCRIPT, sandbox)
    await expect(sandbox.navigator.clipboard.writeText('x')).resolves.toBeUndefined()
    expect(reports).toEqual([{ text: 'x' }])
  })
})

describe('剪贴板载荷校验', () => {
  it('保留文本 / HTML，丢弃空载荷与超长多余部分', () => {
    expect(clipboardPayloadOf({ text: 'a' })).toEqual({ text: 'a' })
    expect(clipboardPayloadOf({ text: 'a', html: '<b>a</b>' })).toEqual({
      text: 'a',
      html: '<b>a</b>'
    })
    expect(clipboardPayloadOf({})).toBeNull()
    expect(clipboardPayloadOf(null)).toBeNull()
    expect(clipboardPayloadOf({ html: '<b>x</b>' })).toEqual({ text: '', html: '<b>x</b>' })
    const long = 'x'.repeat(CLIPBOARD_MAX_CHARS + 10)
    expect(clipboardPayloadOf({ text: long })?.text.length).toBe(CLIPBOARD_MAX_CHARS)
  })
})
