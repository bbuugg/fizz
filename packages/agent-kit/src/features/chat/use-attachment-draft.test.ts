/**
 * 防回归：多标签图片预览完成后只校验本输入框归属，不能用全局焦点会话丢弃附件。
 * 模拟 hook 状态、effect 与延迟预览，不建 DOM、不发请求；取消 / 清空 / 换会话 / 卸载仍须拦住迟到回调。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readImagePreview } from '@fizz/agent-kit/shared/lib/attachments'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useAttachmentDraft } from './use-attachment-draft'

type EffectSlot = { deps: readonly unknown[]; cleanup?: () => void }
type HookState = { index: number; slots: unknown[]; pending: Array<() => void> }
const mocks = vi.hoisted(() => ({
  current: null as HookState | null,
  store: { activeConversationId: 'conversation-b' as string | null },
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => {
    const state = mocks.current!
    const index = state.index++
    if (!(index in state.slots)) state.slots[index] = initial
    return [state.slots[index], (value: unknown) => { state.slots[index] = value }]
  },
  useRef: (initial: unknown) => {
    const state = mocks.current!
    return state.slots[state.index++] ??= { current: initial }
  },
  useEffect: (effect: () => void | (() => void), deps: readonly unknown[]) => {
    const state = mocks.current!
    const index = state.index++
    const previous = state.slots[index] as EffectSlot | undefined
    if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return
    state.pending.push(() => {
      previous?.cleanup?.()
      const cleanup = effect()
      state.slots[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
    })
  },
}))
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
vi.mock('@fizz/agent-kit/shared/lib/stores/agent-store', () => ({
  useAgentStore: { getState: () => mocks.store },
}))
vi.mock('@fizz/agent-kit/shared/lib/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fizz/agent-kit/shared/lib/attachments')>()),
  readImagePreview: vi.fn(),
}))

const panels: Array<{ unmount: () => void }> = []
let previews: Array<{ resolve: (url: string) => void }>

function createPanel(conversationId: string | null = 'conversation-a') {
  const state: HookState = { index: 0, slots: [], pending: [] }
  const uploadFile = vi.fn(async (file: File, _options: { signal: AbortSignal; onProgress: (percent: number) => void }) => ({
    url: `/api/uploads/${file.name}`, mediaType: file.type,
  }))
  const app = { activeConversationId: conversationId, conversations: [], api: { uploadFile } } as unknown as AgentApp
  const panel = {
    uploadFile,
    render(id = app.activeConversationId, commit = true) {
      app.activeConversationId = id
      state.index = 0
      mocks.current = state
      // eslint-disable-next-line react-hooks/rules-of-hooks -- Node 单测重放 hook，不挂载 React 树。
      const draft = useAttachmentDraft(app)
      mocks.current = null
      if (commit) panel.commit()
      return draft
    },
    commit() {
      for (const effect of state.pending.splice(0)) effect()
    },
    unmount() {
      for (const slot of state.slots) (slot as EffectSlot | undefined)?.cleanup?.()
    },
  }
  panels.push(panel)
  return panel
}

const image = () => new File(['image'], 'clipboard.png', { type: 'image/png' })

async function finishPreview(index = 0) {
  previews[index].resolve('data:image/png;base64,preview')
  // 排空预览加工、上传与完成回调的 microtask，不使用真实 FileReader 或网络。
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.store.activeConversationId = 'conversation-b'
  previews = []
  vi.mocked(readImagePreview).mockImplementation(() => new Promise((resolve) => {
    previews.push({ resolve })
  }))
})
afterEach(() => {
  for (const panel of panels.splice(0)) panel.unmount()
})

describe('附件草稿的多标签归属', () => {
  it('全局焦点在 B 时，A 输入框粘贴的图片仍上传到 A', async () => {
    const panel = createPanel()
    const file = image()
    panel.render().onPickFiles([file])
    await finishPreview()
    expect(panel.uploadFile).toHaveBeenCalledExactlyOnceWith(file, expect.any(Object))
    expect(panel.render().attachments).toMatchObject([{ name: 'clipboard.png', uploaded: true }])
  })

  it('读取预览期间切换全局焦点，不取消原输入框的附件', async () => {
    mocks.store.activeConversationId = 'conversation-a'
    const panel = createPanel()
    panel.render().onPickFiles([image()])
    mocks.store.activeConversationId = 'conversation-b'
    await finishPreview()
    expect(panel.uploadFile).toHaveBeenCalledOnce()
    expect(panel.render().attachments).toHaveLength(1)
  })

  it('两个 null 会话草稿的附件相互独立，清空一个不影响另一个', async () => {
    const a = createPanel(null)
    const b = createPanel(null)
    const draftA = a.render()
    draftA.onPickFiles([image()])
    b.render().onPickFiles([image()])
    draftA.clearAttachments()
    await finishPreview(0)
    await finishPreview(1)
    expect(a.uploadFile).not.toHaveBeenCalled()
    expect(a.render().attachments).toEqual([])
    expect(b.uploadFile).toHaveBeenCalledOnce()
    expect(b.render().attachments).toHaveLength(1)
  })

  it.each(['clear', 'restore', 'unmount'] as const)('%s 后的迟到预览不能重新追加附件', async (action) => {
    mocks.store.activeConversationId = 'conversation-a'
    const panel = createPanel()
    const draft = panel.render()
    draft.onPickFiles([image()])
    if (action === 'clear') draft.clearAttachments()
    if (action === 'restore') draft.restoreAttachments([], 'queue')
    if (action === 'unmount') panel.unmount()
    await finishPreview()
    expect(panel.uploadFile).not.toHaveBeenCalled()
  })

  it('本输入框实际换会话后，effect 尚未清理也不能接受旧预览', async () => {
    mocks.store.activeConversationId = 'conversation-a'
    const panel = createPanel()
    panel.render().onPickFiles([image()])
    panel.render('conversation-c', false)
    await finishPreview()
    expect(panel.uploadFile).not.toHaveBeenCalled()
    panel.commit()
    expect(panel.render().attachments).toEqual([])
  })

  it('本输入框换会话再切回，旧预览也不能复活', async () => {
    mocks.store.activeConversationId = 'conversation-a'
    const panel = createPanel()
    panel.render().onPickFiles([image()])
    panel.render('conversation-c')
    panel.render('conversation-a')
    await finishPreview()
    expect(panel.uploadFile).not.toHaveBeenCalled()
    expect(panel.render().attachments).toEqual([])
  })

  it('取消上传后，迟到的上传完成回调不能标记为成功', async () => {
    mocks.store.activeConversationId = 'conversation-a'
    const panel = createPanel()
    let finish!: (value: { url: string; mediaType: string }) => void
    panel.uploadFile.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    panel.render().onPickFiles([image()])
    await finishPreview()
    const draft = panel.render()
    draft.cancelUpload(draft.attachments[0].id)
    expect(panel.uploadFile.mock.calls[0][1].signal.aborted).toBe(true)
    finish({ url: '/api/uploads/late.png', mediaType: 'image/png' })
    await Promise.resolve()
    expect(panel.render().attachments[0].uploaded).toBe(false)
  })
})
