/** 防回归：进入会话页的延迟装载只在进场完成后执行，退回首页时取消并松开消息区。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  flushMobileContentEnter,
  queueMobileContentEnter
} from './mobile-screen'
import {
  holdConversationViewEntry,
  isConversationViewEntryHeld
} from '@fizz/agent-kit/shared/lib/conversation-entry-hold'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const provider = read('./app-provider.tsx')
const shell = read('./app-shell.tsx')
const layer = read('./layout/SwipeBackLayer.tsx')
const main = read('../main.tsx')
const menu = read('./layout/MobilePanelActionsMenu.tsx')
const tabContent = read('../../../../packages/agent-kit/src/features/plugins/PluginTabContent.tsx')
const surface = read('../../../../packages/agent-kit/src/features/plugins/PluginClientSurface.tsx')

describe('mobile conversation entry defer', () => {
  it('切换会话先进页面，进场结束后才执行装载回调', () => {
    const load = vi.fn()
    queueMobileContentEnter(load)
    expect(load).not.toHaveBeenCalled()
    flushMobileContentEnter()
    expect(load).toHaveBeenCalledOnce()
    flushMobileContentEnter()
    expect(load).toHaveBeenCalledOnce()
  })

  it('退回首页取消未执行的装载并松开消息区保持', async () => {
    const { cancelMobileContentEnter } = await import('./mobile-screen')
    const load = vi.fn()
    holdConversationViewEntry('conv-a')
    queueMobileContentEnter(load)
    cancelMobileContentEnter()
    expect(isConversationViewEntryHeld('conv-a')).toBe(false)
    flushMobileContentEnter()
    expect(load).not.toHaveBeenCalled()
  })

  it('手机壳只在从非内容屏进入时保持消息区并在进场完成回调里装消息', () => {
    expect(provider).toContain('const deferEntry = !wasContent && !alreadyMounted')
    expect(provider).toContain('holdConversationViewEntry(conversationId)')
    expect(provider).toContain('queueMobileContentEnter(() => {')
    expect(provider).toContain('releaseConversationViewEntry(conversationId)')
    expect(shell).toContain('onEntered={handleContentEntered}')
    expect(shell).toContain('flushMobileContentEnter()')
    expect(shell).toContain('cancelMobileContentEnter()')
    expect(layer).toContain('onEntered?: () => void')
    expect(layer).toContain('onEnteredRef.current?.()')
    // 只在 SwipeBackLayer 组件内登记；放进上方 useBackSwipe 会引用未定义变量，启动即白屏卡 splash
    expect(layer.match(/const onEnteredRef = useRef\(onEntered\)/g)).toHaveLength(1)
  })

  it('手机没有标签条：离开插件页返回时等退场动画结束再关闭插件标签', () => {
    expect(shell).toContain('isPluginTabKey(key)')
    expect(shell).toContain('onExited={handleContentExited}')
    expect(shell).toContain('closeTab(key)')
    // 不能在 onBack 阶段同步关：卸载整棵插件树会卡住右滑/退场动画
    expect(shell).toContain('onBack={handleContentBack}')
    expect(layer).toContain('onExited?: () => void')
    expect(layer).toContain('onExitedRef.current?.()')
  })

  it('手机版插件 openView 走页内视图栈：返回先逐级 pop，栈底才离开并延迟关闭插件标签', () => {
    expect(main).toContain('setPluginViewStackMode(true)')
    expect(tabContent).toContain('ensurePluginViewStack(tabKey')
    expect(tabContent).toContain('askPluginViewCloseGuards(tabKey)')
    expect(surface).toContain('pushPluginView(tabKey')
    expect(shell).toContain('popPluginView(key)')
    expect(shell).toContain('onBack={handleContentBack}')
    expect(shell).toContain('handleContentBack();')
    expect(layer).toContain('onBack: () => boolean | void')
    expect(layer).toContain('if (handled === true && el) snapBack(el)')
  })

  it('插件顶栏提供显式关闭入口，并经过标签关闭守卫', () => {
    expect(menu).toContain("tr('关闭插件页面')")
    expect(shell).toContain('askTabCloseGuards([key])')
    expect(shell).toContain('onClosePlugin={closePluginPage}')
    expect(shell).toContain('handleContentEntered')
  })
})
