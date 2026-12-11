/** 防回归：只有前台真正显示且已同步对应轮次的会话才已读；旧缓存与遮挡不能偷清红点。 */
import { describe, expect, it, vi } from 'vitest'
import { conversationTabsInView, createConversationSeenBlockers, createConversationSeenTracker, isConversationViewForeground, unseenConversationsInView } from './conversation-seen'
import type { PanelState } from './panel-groups'

describe('isConversationViewForeground', () => {
  const front = { pageVisible: true, windowFocused: true, nativeShell: false, nativeAppActive: true, contentVisible: true }
  it('网页 / 桌面必须同时可见并获得窗口焦点', () => {
    expect(isConversationViewForeground(front)).toBe(true)
    expect(isConversationViewForeground({ ...front, pageVisible: false })).toBe(false)
    expect(isConversationViewForeground({ ...front, windowFocused: false })).toBe(false)
  })
  it('安卓以原生 App 状态为准，不信 WebView 仍然声称 visible / hasFocus', () => {
    expect(isConversationViewForeground({ ...front, nativeShell: true, nativeAppActive: false })).toBe(false)
    expect(isConversationViewForeground({ ...front, nativeShell: true, windowFocused: false })).toBe(true)
  })

  it('手机侧栏、设置、AI 助手或命令面板挡住正文时，即使 App 在前台也不能确认已读', () => {
    expect(isConversationViewForeground({ ...front, contentVisible: true })).toBe(true)
    expect(isConversationViewForeground({ ...front, contentVisible: false })).toBe(false)
    expect(isConversationViewForeground({ ...front, nativeShell: true, contentVisible: false })).toBe(false)
  })
})

describe('conversationTabsInView', () => {
  const state: PanelState = {
    layout: { type: 'split', id: 'split', direction: 'row', sizes: [0.5, 0.5],
      children: [{ id: 'l', type: 'leaf', groupId: 'left' }, { id: 'r', type: 'leaf', groupId: 'right' }] },
    groups: {
      left: { id: 'left', tabIds: ['chat:left'], activeTabId: 'chat:left' },
      right: { id: 'right', tabIds: ['chat:right'], activeTabId: 'chat:right' },
      stale: { id: 'stale', tabIds: ['chat:stale'], activeTabId: 'chat:stale' }
    },
    activeGroupId: 'right'
  }

  it('桌面分屏只包含布局树实际显示的组，不包含残留组', () => {
    expect(conversationTabsInView(state, false)).toEqual(['chat:left', 'chat:right'])
  })

  it('手机只包含焦点组，不把 invisible 的旧分屏会话当作已查看', () => {
    expect(conversationTabsInView(state, true)).toEqual(['chat:right'])
    expect(conversationTabsInView({ ...state, activeGroupId: 'missing' }, true)).toEqual([])
  })
})

describe('unseenConversationsInView', () => {
  const conversations = [
    { id: 'a', unseen: true },
    { id: 'b', unseen: true },
    { id: 'seen' }
  ]
  const slices = { a: { loading: false }, b: { loading: false }, seen: { loading: false } }

  it('只认实际显示且已装载的会话，不拿全局 activeConversationId 推断', () => {
    expect(unseenConversationsInView(conversations, ['b', 'seen'], slices)).toEqual([conversations[1]])
    expect(unseenConversationsInView(conversations, [], slices)).toEqual([])
  })

  it('分屏同时显示的会话都可已读，隐藏的后台标签不算', () => {
    expect(unseenConversationsInView(conversations, ['a', 'b', 'a'], slices)).toEqual([conversations[0], conversations[1]])
  })

  it('现场缺失、装载中、装载失败或正在回放时不算已经看到结果', () => {
    for (const slice of [
      undefined,
      { loading: true },
      { loading: false, error: 'offline' },
      { loading: false, replaying: true },
      { loading: false, recoveryPhase: 'syncing' },
      { loading: false, reconnectNotice: { attempt: 1 } }
    ]) {
      expect(unseenConversationsInView(conversations, ['a'], slice ? { a: slice } : {})).toEqual([])
    }
  })

  it('重连只收到新轮次红点、正文仍是旧缓存时不能确认已读', () => {
    const unread = [{ id: 'a', unseen: true, unseenRunId: 'run-new' }]
    expect(unseenConversationsInView(unread, ['a'], { a: { loading: false } })).toEqual([])
    const old = { loading: false, loadedUnseenRunId: 'run-old', lastFinishedRequestId: 'run-old' }
    expect(unseenConversationsInView(unread, ['a'], { a: old })).toEqual([])
    expect(unseenConversationsInView(unread, ['a'], { a: { ...old, loadedUnseenRunId: 'run-new' } })).toEqual(unread)
    expect(unseenConversationsInView(unread, ['a'], { a: { ...old, lastFinishedRequestId: 'run-new' } })).toEqual(unread)
  })
})

describe('createConversationSeenTracker', () => {
  it('抽屉里等当前会话完成不发已读请求；关闭抽屉真正查看后才清红点', async () => {
    const mark = vi.fn().mockResolvedValue([])
    const track = createConversationSeenTracker(mark)
    const unread = [{ id: 'a', unseen: true, unseenRunId: 'finished-in-drawer' }]
    const page = { pageVisible: true, windowFocused: true, nativeShell: true, nativeAppActive: true }
    await track(unread, isConversationViewForeground({ ...page, contentVisible: false }))
    expect(mark).not.toHaveBeenCalled()
    await track(unread, isConversationViewForeground({ ...page, contentVisible: true }))
    expect(mark).toHaveBeenCalledExactlyOnceWith('a', 'finished-in-drawer')
  })

  it('后台不清除红点，回到前台后才确认已读', async () => {
    const mark = vi.fn().mockResolvedValue([])
    const track = createConversationSeenTracker(mark)
    await track([{ id: 'a' }], false)
    expect(mark).not.toHaveBeenCalled()
    await track([{ id: 'a' }], true)
    expect(mark).toHaveBeenCalledWith('a', null)
  })

  it('请求在途时合并重复确认，之后新一轮未读仍能再次确认', async () => {
    let resolve!: () => void
    const mark = vi.fn(() => new Promise<void>((done) => { resolve = done }))
    const track = createConversationSeenTracker(mark)
    const first = track([{ id: 'a' }], true)
    await track([{ id: 'a' }], true)
    expect(mark).toHaveBeenCalledTimes(1)
    resolve()
    await first
    const next = track([{ id: 'a' }], true)
    expect(mark).toHaveBeenCalledTimes(2)
    resolve()
    await next
  })

  it('确认失败不抛到 UI，下次切回或重连可以重试', async () => {
    const mark = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([])
    const track = createConversationSeenTracker(mark)
    await expect(track([{ id: 'a' }], true)).resolves.toBeUndefined()
    await track([{ id: 'a' }], true)
    expect(mark).toHaveBeenCalledTimes(2)
  })

  it('新轮次未读不会被旧轮次在途的确认挡住，携带轮次防止迟到清除', async () => {
    const resolves: (() => void)[] = []
    const mark = vi.fn(() => new Promise<void>((resolve) => { resolves.push(resolve) }))
    const track = createConversationSeenTracker(mark)
    const first = track([{ id: 'a', unseenRunId: 'run-1' }], true)
    const second = track([{ id: 'a', unseenRunId: 'run-2' }], true)
    expect(mark.mock.calls).toEqual([['a', 'run-1'], ['a', 'run-2']])
    for (const resolve of resolves) resolve()
    await Promise.all([first, second])
  })
})

describe('createConversationSeenBlockers', () => {
  it('项目设置覆盖正文时不发已读；关闭最后一个弹窗后恢复，清理幂等', async () => {
    const blockers = createConversationSeenBlockers()
    const changed = vi.fn()
    const unsubscribe = blockers.subscribe(changed)
    const mark = vi.fn().mockResolvedValue(undefined)
    const track = createConversationSeenTracker(mark)
    const unread = [{ id: 'a', unseenRunId: 'finished-in-settings' }]
    const releaseSettings = blockers.acquire()
    const releaseOther = blockers.acquire()
    await track(unread, !blockers.getSnapshot())
    expect(mark).not.toHaveBeenCalled()
    releaseSettings()
    releaseSettings()
    expect(blockers.getSnapshot()).toBe(true)
    releaseOther()
    expect(blockers.getSnapshot()).toBe(false)
    expect(changed).toHaveBeenCalledTimes(2)
    await track(unread, !blockers.getSnapshot())
    expect(mark).toHaveBeenCalledExactlyOnceWith('a', 'finished-in-settings')
    unsubscribe()
    blockers.acquire()()
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
