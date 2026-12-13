/**
 * 会话草稿存档的语义：按会话隔离、空内容删除、读写失败静默。
 *
 * 这里没有业务逻辑，坏了的后果是「刷新后草稿串到别的会话」或「悄悄丢字」，
 * 所以把几条边界钉住。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearChatDraft, createChatDraftWriter, loadChatDraft, loadDraftWorkspace, saveChatDraft, saveDraftWorkspace, shouldClearChatDraft, storedNewChatDrafts } from './chat-draft'
import { DRAFT_PANEL_SCOPE } from './panel-session'

const PREFIX = 'fizz.agent.chat.draft.v1:'

class FakeStorage {
  map = new Map<string, string>()
  failWrites = false

  get length(): number { return this.map.size }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new DOMException('quota', 'QuotaExceededError')
    this.map.set(key, value)
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }
}

let storage: FakeStorage

beforeEach(() => {
  storage = new FakeStorage()
  vi.stubGlobal('localStorage', storage)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('chat-draft', () => {
  it('多草稿按独立地址恢复正文和工作区，兼容旧单草稿，不混入已有会话', () => {
    saveDraftWorkspace('draft:a', 'ws-a')
    saveDraftWorkspace('draft:b', null)
    saveChatDraft('draft:a', 'A 的正文')
    saveChatDraft('draft:b', 'B 的正文')
    saveChatDraft('draft', '升级前的正文')
    saveChatDraft('conv-a', '已有会话的正文')
    expect(storedNewChatDrafts()).toEqual(['draft:a', 'draft:b', 'draft'])
    expect(loadDraftWorkspace('draft:a', 'other')).toBe('ws-a')
    expect(loadDraftWorkspace('draft:b', 'other')).toBeNull()
    clearChatDraft('draft:a')
    expect(storedNewChatDrafts()).toEqual(['draft:b', 'draft'])
    expect(loadChatDraft('draft:b')).toBe('B 的正文')
    expect(loadDraftWorkspace('draft:a', 'fallback')).toBe('fallback')
  })

  it('没有正文的草稿不落工作区元数据，正文清空再写仍恢复本草稿工作区', () => {
    saveDraftWorkspace('draft:empty', 'ws-a')
    expect(storage.length).toBe(0)
    saveChatDraft('draft:empty', '第一版')
    saveChatDraft('draft:empty', '')
    expect(storage.length).toBe(0)
    saveChatDraft('draft:empty', '第二版')
    expect(loadDraftWorkspace('draft:empty', 'other')).toBe('ws-a')
    clearChatDraft('draft:empty')
  })
  it('按会话隔离并原样读回', () => {
    saveChatDraft('conv-a', '给 A 的半句话')
    saveChatDraft('conv-b', '给 B 的半句话')

    expect(loadChatDraft('conv-a')).toBe('给 A 的半句话')
    expect(loadChatDraft('conv-b')).toBe('给 B 的半句话')
    expect(loadChatDraft('conv-c')).toBeNull()
  })

  it('草稿键是「新对话」的常量作用域时也能存', () => {
    saveChatDraft(DRAFT_PANEL_SCOPE, '还没建会话')
    expect(storage.getItem(`${PREFIX}${DRAFT_PANEL_SCOPE}`)).toBe('还没建会话')
  })

  it('空内容 = 删掉这一条，不留空串', () => {
    saveChatDraft('conv-a', '有字')
    saveChatDraft('conv-a', '')
    expect(storage.getItem(`${PREFIX}conv-a`)).toBeNull()
    expect(loadChatDraft('conv-a')).toBeNull()
  })

  it('显式清除同样删掉这一条', () => {
    saveChatDraft('conv-a', '有字')
    clearChatDraft('conv-a')
    expect(loadChatDraft('conv-a')).toBeNull()
  })

  it('超长草稿不落盘，且不会把旧草稿当成新内容留下', () => {
    saveChatDraft('conv-a', '旧草稿')
    saveChatDraft('conv-a', 'x'.repeat(300_000))
    expect(loadChatDraft('conv-a')).toBeNull()
  })

  it('storage 写失败 / 读失败都不抛异常', () => {
    storage.failWrites = true
    expect(() => saveChatDraft('conv-a', '写不进去')).not.toThrow()
    expect(loadChatDraft('conv-a')).toBeNull()
    expect(() => clearChatDraft('conv-a')).not.toThrow()
  })
})

describe('shouldClearChatDraft', () => {
  it('提交后没动过 → 收草稿', () => {
    expect(shouldClearChatDraft('docker ps', 'docker ps')).toBe(true)
  })

  it('只差尾随空白 / 换行 → 仍然收（用户报的「发出去了框没清空」）', () => {
    expect(shouldClearChatDraft('docker ps ', 'docker ps')).toBe(true)
    expect(shouldClearChatDraft('docker ps\n', 'docker ps')).toBe(true)
    expect(shouldClearChatDraft('  docker ps\n\n', 'docker ps')).toBe(true)
    expect(shouldClearChatDraft('\ndocker ps', 'docker ps')).toBe(true)
  })

  it('提交后真的又敲了字 → 保留（不能抹掉用户新写的内容）', () => {
    expect(shouldClearChatDraft('docker ps -a', 'docker ps')).toBe(false)
    expect(shouldClearChatDraft('next', 'docker ps')).toBe(false)
  })

  it('用户把内容全删了再发一遍 → 收草稿', () => {
    expect(shouldClearChatDraft('', '')).toBe(true)
    expect(shouldClearChatDraft('   ', '')).toBe(true)
  })
})

// 防回归：连续打字 / 长按退格不能逐字同步写盘；补存、清空和换地址不能恢复过期正文。
describe('合并草稿写入', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('连续输入只在时间窗结束后保存最新正文', () => {
    const writer = createChatDraftWriter()
    const write = vi.spyOn(storage, 'setItem')
    writer.schedule('conv-a', 'a')
    writer.schedule('conv-a', 'ab')
    writer.schedule('conv-a', 'abc')
    expect(write).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(write).toHaveBeenCalledExactlyOnceWith(`${PREFIX}conv-a`, 'abc')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('持续输入不会一直推迟保存，长按退格最后保存空内容', () => {
    const writer = createChatDraftWriter()
    writer.schedule('conv-a', 'abc')
    vi.advanceTimersByTime(100)
    writer.schedule('conv-a', 'ab')
    vi.advanceTimersByTime(100)
    expect(loadChatDraft('conv-a')).toBe('ab')
    writer.schedule('conv-a', 'a')
    writer.schedule('conv-a', '')
    vi.advanceTimersByTime(200)
    expect(loadChatDraft('conv-a')).toBeNull()
  })

  it('刷新 / 隐藏 / 卸载时可立即补存且不会重复写', () => {
    const writer = createChatDraftWriter()
    const write = vi.spyOn(storage, 'setItem')
    writer.schedule('conv-a', '最后一笔')
    writer.flush()
    expect(loadChatDraft('conv-a')).toBe('最后一笔')
    writer.flush()
    vi.runAllTimers()
    expect(write).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('发送清空 / 草稿搬迁取消旧写入，不让定时器把正文复活', () => {
    const writer = createChatDraftWriter()
    writer.schedule('draft:old', '已提交')
    writer.cancel()
    clearChatDraft('draft:old')
    saveChatDraft('conv-new', '新写的正文')
    vi.runAllTimers()
    expect(loadChatDraft('draft:old')).toBeNull()
    expect(loadChatDraft('conv-new')).toBe('新写的正文')
  })

  it('从侧栏关闭未发送草稿时，外部清理也撤掉待写内容，卸载不能复活已关闭的标签', () => {
    const writer = createChatDraftWriter()
    writer.schedule('draft:closed', '还没到写盘时机')
    clearChatDraft('draft:closed')
    writer.flush()
    vi.runAllTimers()
    expect(loadChatDraft('draft:closed')).toBeNull()
    expect(storedNewChatDrafts()).not.toContain('draft:closed')
  })

  it('不同面板的待写草稿互不覆盖，仍保存工作区归属', () => {
    const a = createChatDraftWriter()
    const b = createChatDraftWriter()
    saveDraftWorkspace('draft:a', 'ws-a')
    a.schedule('draft:a', 'A')
    b.schedule('draft:b', 'B')
    a.flush()
    expect(loadChatDraft('draft:b')).toBeNull()
    vi.runAllTimers()
    expect(loadChatDraft('draft:a')).toBe('A')
    expect(loadChatDraft('draft:b')).toBe('B')
    expect(loadDraftWorkspace('draft:a', null)).toBe('ws-a')
    clearChatDraft('draft:a')
  })

  it('存储禁用时补存不抛异常，也不留下待写定时器', () => {
    const writer = createChatDraftWriter()
    storage.failWrites = true
    writer.schedule('conv-a', '正文')
    expect(() => writer.flush()).not.toThrow()
    expect(vi.getTimerCount()).toBe(0)
  })
})
