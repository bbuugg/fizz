/**
 * 防回归：输入的逐字订阅只能落在输入区，不能让整个消息历史跟着打字 / 连续退格重渲。
 * 保留草稿迁移 / 迟到的发送清理回调用例，用模拟 hook 重放状态与 effect，不依赖 DOM。
 * Node 环境检查装配边界；不冒充浏览器输入延迟或布局的实测。
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PromptInputProvider, type PromptInputControllerProps } from './prompt-input'
import { loadChatDraft } from '@fizz/agent-kit/shared/lib/chat-draft'
import { DRAFT_PANEL_SCOPE } from '@fizz/agent-kit/shared/lib/panel-session'

const hooks = vi.hoisted(() => ({
  index: 0,
  slots: [] as unknown[],
  effects: [] as Array<() => void | (() => void)>,
  cleanups: [] as Array<() => void>,
}))
vi.mock('react', async (importOriginal) => {
  const memo = (factory: () => unknown, deps: unknown[]) => {
    const index = hooks.index++
    const previous = hooks.slots[index] as { deps: unknown[]; value: unknown } | undefined
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      hooks.slots[index] = { deps, value: factory() }
    }
    return (hooks.slots[index] as { value: unknown }).value
  }
  return {
    ...(await importOriginal<typeof import('react')>()),
    useState: (initial: unknown) => {
      const index = hooks.index++
      if (!(index in hooks.slots)) {
        hooks.slots[index] = typeof initial === 'function' ? initial() : initial
      }
      return [hooks.slots[index], (value: unknown) => {
        hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value
      }]
    },
    useRef: (initial: unknown) => {
      const index = hooks.index++
      return hooks.slots[index] ??= { current: initial }
    },
    useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useMemo: memo,
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const index = hooks.index++
      const previous = hooks.slots[index] as unknown[] | undefined
      if (!previous || deps.some((value, i) => !Object.is(value, previous[i]))) {
        hooks.effects.push(effect)
        hooks.slots[index] = deps
      }
    },
  }
})

function render(draftKey: string) {
  hooks.index = 0
  const element = PromptInputProvider({ draftKey })
  const actions = element.props.value as { setInput: (text: string) => void; clear: () => void; getInput: () => string }
  const controller: PromptInputControllerProps = element.props.children.props.value
  return {
    actions,
    input: controller.textInput,
    commit: () => {
      const effects = hooks.effects.splice(0)
      for (const effect of effects) {
        const cleanup = effect()
        if (cleanup) hooks.cleanups.push(cleanup)
      }
    },
  }
}

function unmount() {
  for (const cleanup of hooks.cleanups.splice(0)) cleanup()
}

function reopen(draftKey: string) {
  unmount()
  hooks.slots = []
  hooks.effects = []
  return render(draftKey)
}

beforeEach(() => {
  hooks.index = 0
  hooks.slots = []
  hooks.effects = []
  hooks.cleanups = []
  vi.useFakeTimers()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
    removeItem: (key: string) => { storage.delete(key) },
  })
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
})
afterEach(() => {
  unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('PromptInputProvider 草稿发送清理', () => {
  it('已有会话发送后同步清除存档，关闭标签再打开输入框为空', () => {
    const first = render('conv-a')
    first.commit()
    first.input.setInput('已发送的消息')
    render('conv-a').input.clear()
    vi.runAllTimers()
    expect(loadChatDraft('conv-a')).toBeNull()
    expect(reopen('conv-a').input.value).toBe('')
  })

  it('草稿已迁移到会话后，提交时捕获的清理回调也必须清掉新键', () => {
    const first = render(DRAFT_PANEL_SCOPE)
    first.commit()
    first.input.setInput('第一条消息')
    const submitting = render(DRAFT_PANEL_SCOPE)
    submitting.commit()

    render('conv-a').commit()
    expect(loadChatDraft('conv-a')).toBe('第一条消息')
    submitting.input.clear()
    vi.runAllTimers()

    expect(loadChatDraft(DRAFT_PANEL_SCOPE)).toBeNull()
    expect(loadChatDraft('conv-a')).toBeNull()
    expect(reopen('conv-a').input.value).toBe('')
  })

  it('发送清理发生在迁移 effect 前，effect 不能把旧正文重新存回去', () => {
    const first = render(DRAFT_PANEL_SCOPE)
    first.commit()
    first.input.setInput('第一条消息')
    const submitting = render(DRAFT_PANEL_SCOPE)
    submitting.commit()

    const migrated = render('conv-a')
    submitting.input.clear()
    migrated.commit()
    vi.runAllTimers()

    expect(loadChatDraft(DRAFT_PANEL_SCOPE)).toBeNull()
    expect(loadChatDraft('conv-a')).toBeNull()
    expect(reopen('conv-a').input.value).toBe('')
  })

  it('迁移前捕获的输入回调只写当前会话，未发送的新草稿仍可恢复', () => {
    const first = render(DRAFT_PANEL_SCOPE)
    first.commit()
    render('conv-a').commit()
    first.input.setInput('接着写的下一条')
    vi.advanceTimersByTime(200)

    expect(loadChatDraft(DRAFT_PANEL_SCOPE)).toBeNull()
    expect(loadChatDraft('conv-a')).toBe('接着写的下一条')
    expect(reopen('conv-a').input.value).toBe('接着写的下一条')
  })

  it('迁移 effect 尚未执行时继续输入，不能用渲染时的旧值覆盖新草稿', () => {
    const first = render(DRAFT_PANEL_SCOPE)
    first.commit()
    first.input.setInput('原来的草稿')
    render(DRAFT_PANEL_SCOPE).commit()

    const migrated = render('conv-a')
    migrated.input.setInput('接着写的新草稿')
    migrated.commit()
    vi.runAllTimers()

    expect(loadChatDraft(DRAFT_PANEL_SCOPE)).toBeNull()
    expect(loadChatDraft('conv-a')).toBe('接着写的新草稿')
    expect(reopen('conv-a').input.value).toBe('接着写的新草稿')
  })
})

describe('PromptInputProvider 输入热路径', () => {
  it('稳定动作不随输入变化，getInput 在 React 下一次渲染前也能读到最新正文', () => {
    const first = render('conv-a')
    first.commit()
    first.input.setInput('a')
    expect(first.actions.getInput()).toBe('a')
    const next = render('conv-a')
    next.commit()
    expect(next.actions).toBe(first.actions)
    expect(next.input.value).toBe('a')
    expect(loadChatDraft('conv-a')).toBeNull()
    next.input.setInput('ab')
    expect(first.actions.getInput()).toBe('ab')
    unmount()
    expect(loadChatDraft('conv-a')).toBe('ab')
  })

  it.each(['pagehide', 'visibilitychange'])('%s 补存最后一笔且取消定时器，卸载后移除监听', (event) => {
    const first = render('conv-a')
    first.commit()
    first.input.setInput('最后一笔')
    expect(loadChatDraft('conv-a')).toBeNull()
    if (event === 'pagehide') window.dispatchEvent(new Event(event))
    else {
      Object.assign(document, { visibilityState: 'hidden' })
      document.dispatchEvent(new Event(event))
    }
    expect(loadChatDraft('conv-a')).toBe('最后一笔')
    expect(vi.getTimerCount()).toBe(0)
    const removeWindow = vi.spyOn(window, 'removeEventListener')
    const removeDocument = vi.spyOn(document, 'removeEventListener')
    unmount()
    expect(removeWindow).toHaveBeenCalledWith('pagehide', expect.any(Function))
    expect(removeDocument).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })
})

const provider = readFileSync(new URL('./prompt-input.tsx', import.meta.url), 'utf8')
const panel = readFileSync(new URL('../../features/chat/ChatPanel.tsx', import.meta.url), 'utf8')
const initialPage = readFileSync(new URL('../../features/chat/NewTaskView.tsx', import.meta.url), 'utf8')
const composer = readFileSync(new URL('../../features/chat/composer.tsx', import.meta.url), 'utf8')

describe('输入草稿的渲染与存储边界', () => {
  it('消息面板只取稳定写动作，逐字订阅留在独立输入组件', () => {
    expect(panel).toContain('usePromptInputActions()')
    expect(panel).not.toContain('usePromptInputController()')
    expect(panel).not.toContain('useMainComposerProps(')
    expect(panel).toContain('<MainChatComposer')
    expect(initialPage).toContain('<MainChatComposer')
    expect(initialPage).not.toContain('useMainComposerProps(')
  })

  it('输入事件只排队写盘，离开页面与卸载时补存', () => {
    const setInput = provider.slice(provider.indexOf('const setInput = useCallback('), provider.indexOf('const clearInput = useCallback('))
    expect(setInput).not.toContain('saveChatDraft(')
    expect(setInput).toContain('draftWriter.schedule(')
    expect(provider).toContain('"pagehide"')
    expect(provider).toContain('"visibilitychange"')
    expect(provider).toContain('draftWriter.flush()')
  })

  it('编辑器初始化文档只解析一次，不在每次按键渲染时重新解析整份草稿', () => {
    expect(composer).toContain('useState(() => parseComposerDoc(value))')
    expect(composer).toContain('content: initialContent')
    expect(composer).not.toContain('content: parseComposerDoc(value)')
  })
})
