/**
 * 会话标签身份模型：**标签 key 是身份，不是业务地址**。
 *
 * 这里钉的是会话功能的地基。每条用例对应一个真实报过的 bug，或一个「改回去就会复发」的
 * 不变量 —— 改会话标签的开标签 / 指向逻辑前先读一遍：
 *
 * 1. 草稿发出第一条消息 → 那颗草稿标签**原地**变成会话标签：key、位置、焦点都不动
 *    （用户报的「发个消息，右侧面板重建 / 终端历史没了」「又开了一个标签页」）；
 * 2. 一条会话最多一颗标签；每次新建草稿都是独立标签，不能覆盖其他面板；
 * 3. 「当前会话变了」的对齐只有一条规则（`alignConversationTab`），三端共用。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  activeTabKey,
  allTabKeys,
  closeTab,
  openTab,
  getPanelState,
  splitTab,
  tabOwners,
  resetLayout,
  replacePanelState,
  setSingleTabMode
} from '@fizz/agent-kit/shared/lib/panel-store'
import { initialState } from '@fizz/agent-kit/shared/lib/panel-groups'
import {
  alignConversationTab,
  bindConversationTab,
  conversationOfTab,
  newConversationTabKey,
  openConversationTab,
  openNewConversationTab,
  pruneClosedConversationTabs,
  restoreConversationTabs,
  staleConversationTabs,
  tabOfConversation
} from './conversation-tabs'

beforeEach(() => {
  setSingleTabMode(false)
  resetLayout([])
})

afterEach(() => {
  setSingleTabMode(false)
})

describe('对话标签的指向表', () => {
  it('分屏后在当前组连续新建，不替换其他组的标签、位置或可见面板', () => {
    const first = openNewConversationTab()
    const existing = openConversationTab('conv-existing')
    const group = getPanelState().activeGroupId
    splitTab(first, group, 'right')
    const before = tabOwners(getPanelState())
    const newDraft = openNewConversationTab()
    const after = tabOwners(getPanelState())
    expect(after.get(first)?.groupId).toBe(before.get(first)?.groupId)
    expect(after.get(existing)).toEqual(before.get(existing))
    expect(after.get(newDraft)?.groupId).toBe(before.get(first)?.groupId)
    expect(conversationOfTab(first)).toBeNull()
    expect(conversationOfTab(existing)).toBe('conv-existing')
  })
  it('草稿标签指向「没有」，不是会话；工具标签根本不在表里', () => {
    const draft = openNewConversationTab()
    openTab('local:1')

    expect(newConversationTabKey()).toBe(draft)
    expect(conversationOfTab(draft)).toBeNull()
    expect(conversationOfTab('local:1')).toBeUndefined()
  })

  it('恢复按原 key 填回指向，并把自增序号顶到恢复的最大值', () => {
    restoreConversationTabs([
      { key: 'chat:7', conversationId: 'conv-7' },
      { key: 'chat:9', conversationId: null, sessionId: 'a12bb254-1663-4a8d-9fa5-2fdeec5cd537' }
    ])
    replacePanelState(initialState(['chat:7', 'chat:9']))
    expect(conversationOfTab('chat:7')).toBe('conv-7')
    expect(conversationOfTab('chat:9')).toBeNull()
    expect(openNewConversationTab()).toBe('chat:10')
  })

  it('一条会话最多一颗标签：再开只是切过去，不新开', () => {
    const first = openConversationTab('conv-a')
    const second = openConversationTab('conv-a')

    expect(second).toBe(first)
    expect(allTabKeys()).toEqual([first])
    expect(tabOfConversation('conv-a')).toBe(first)
    expect(conversationOfTab(first)).toBe('conv-a')
  })

  it('多次新建各开一颗草稿，已有会话与草稿都不动', () => {
    const first = openNewConversationTab()
    openConversationTab('conv-a') // 焦点挪走
    const second = openNewConversationTab()

    expect(second).not.toBe(first)
    expect(allTabKeys().filter((key) => conversationOfTab(key) === null)).toEqual([first, second])
    expect(activeTabKey()).toBe(second)
    expect(tabOfConversation('conv-a')).not.toBeNull()
  })

  it('标签关掉后指向回收；同一条会话再开是一颗全新的标签（不复用旧身份）', () => {
    const first = openConversationTab('conv-a')
    closeTab(first)

    expect(tabOfConversation('conv-a')).toBeNull()
    expect(conversationOfTab(first)).toBeUndefined()

    const second = openConversationTab('conv-a')
    expect(second).not.toBe(first)
    // 旧 key 不再被认作任何标签（按它索引的现场 / 守卫随之失效，正是想要的）
    expect(conversationOfTab(first)).toBeUndefined()
  })

  it('会话 id 与标签 key 长得不一样（key 里解析不出会话 id）', () => {
    expect(openConversationTab('conv-a')).not.toBe('conv-a')
    expect(openConversationTab('conv-a')).toMatch(/^chat:\d+$/)
  })
})

describe('草稿 → 会话：只换指向，不换身份', () => {
  it('多草稿时只绑定明确来源；没有来源只认焦点草稿，不认第一颗', () => {
    const first = openNewConversationTab()
    const second = openNewConversationTab()
    alignConversationTab('conv-second', {})
    expect(conversationOfTab(first)).toBeNull()
    expect(conversationOfTab(second)).toBe('conv-second')
    const third = openNewConversationTab()
    alignConversationTab('conv-first', { sourceTab: { tabKey: first } })
    expect(conversationOfTab(first)).toBe('conv-first')
    expect(conversationOfTab(third)).toBeNull()
    expect(activeTabKey()).toBe(third)
  })
  it('草稿是唯一标签时发出第一条消息：同一颗标签，位置 / 焦点都不动', () => {
    const draft = openNewConversationTab()

    alignConversationTab('conv-new', { sourceTab: { tabKey: draft } })

    expect(allTabKeys()).toEqual([draft])
    expect(activeTabKey()).toBe(draft)
    expect(conversationOfTab(draft)).toBe('conv-new')
    expect(tabOfConversation('conv-new')).toBe(draft)
    expect(newConversationTabKey()).toBeNull()
  })

  /**
   * 用户报的「发个消息怎么又开了一个标签页」：旁边还开着别的标签时，草稿不能留着、
   * 旁边再冒出一条会话标签。
   */
  it('旁边还开着别的标签：只动草稿这一颗，其它标签原样保留、位置不变', () => {
    const a = openConversationTab('conv-a')
    const draft = openNewConversationTab()
    expect(activeTabKey()).toBe(draft)

    alignConversationTab('conv-b', { sourceTab: { tabKey: draft } })

    // 草稿还在第 2 颗的位置上，只是换了指向；没有新 key 混进来
    expect(allTabKeys()).toEqual([a, draft])
    expect(conversationOfTab(draft)).toBe('conv-b')
    expect(activeTabKey()).toBe(draft)
  })

  /**
   * 建会话是异步的（ACP 要起进程）：用户等不及切去看别的标签，回来时草稿已经不是焦点
   * —— 判据不能是「草稿此刻是不是焦点」，否则又回到「草稿留着 + 多出一条」。
   */
  it('等建会话时切去了别的标签：草稿照样接下这条会话，焦点留在用户正看的那颗上', () => {
    const draft = openNewConversationTab()
    openConversationTab('conv-a') // 用户切走了
    expect(activeTabKey()).toBe(tabOfConversation('conv-a'))

    alignConversationTab('conv-new', { sourceTab: { tabKey: draft } })

    expect(conversationOfTab(draft)).toBe('conv-new')
    expect(tabOfConversation('conv-new')).toBe(draft)
    // 焦点没被抢
    expect(activeTabKey()).toBe(tabOfConversation('conv-a'))
  })

  it('发起创建的草稿已关闭时，旧请求不会认领后来打开的新草稿', () => {
    const sourceDraft = openNewConversationTab()
    closeTab(sourceDraft)
    const replacementDraft = openNewConversationTab()

    alignConversationTab('conv-old-request', { sourceTab: { tabKey: sourceDraft } })

    expect(conversationOfTab(replacementDraft)).toBeNull()
    expect(tabOfConversation('conv-old-request')).not.toBe(replacementDraft)
    expect(activeTabKey()).toBe(replacementDraft)
  })

  it('handoff 没有来源标签时也不把当前草稿误当成发起者', () => {
    const replacementDraft = openNewConversationTab()

    alignConversationTab('conv-without-source', { sourceTab: { tabKey: null } })

    expect(conversationOfTab(replacementDraft)).toBeNull()
    expect(tabOfConversation('conv-without-source')).not.toBe(replacementDraft)
  })

  it('上一颗草稿已经指向会话后再来一条：没有草稿可指 → 新开一颗，不动已有标签', () => {
    const draft = openNewConversationTab()
    alignConversationTab('conv-1', { sourceTab: { tabKey: draft } })

    alignConversationTab('conv-2', {})

    expect(conversationOfTab(draft)).toBe('conv-1')
    expect(tabOfConversation('conv-2')).not.toBe(draft)
    expect(allTabKeys()).toHaveLength(2)
  })

  it('草稿正被看着时恢复出会话（启动恢复）：由草稿接下，不并排多出一张「新对话」', () => {
    const draft = openNewConversationTab()

    alignConversationTab('conv-restored', {})

    expect(allTabKeys()).toEqual([draft])
    expect(conversationOfTab(draft)).toBe('conv-restored')
  })

  /**
   * 删掉当前会话时 store 会把当前会话切到邻居：这时**不能**把后台那张草稿指过去，
   * 否则草稿里的终端现场凭空变成邻居会话的。
   */
  it('草稿挂在后台、会话也不是草稿建的 → 正常新开，草稿不动', () => {
    const draft = openNewConversationTab()
    openConversationTab('conv-a')

    alignConversationTab('conv-b', {})

    expect(conversationOfTab(draft)).toBeNull()
    expect(tabOfConversation('conv-b')).not.toBe(draft)
    expect(allTabKeys().length).toBe(3)
  })

  it('没有草稿 → 正常新开', () => {
    openConversationTab('conv-a')

    alignConversationTab('conv-b', {})

    expect(tabOfConversation('conv-b')).not.toBeNull()
  })

  it('会话已经有标签 → 什么都不做（连指向都不碰）', () => {
    const draft = openNewConversationTab()
    const existing = openConversationTab('conv-a')

    alignConversationTab('conv-a', { sourceTab: { tabKey: draft } })

    expect(allTabKeys()).toEqual([draft, existing])
    expect(conversationOfTab(draft)).toBeNull()
  })

  it('bindConversationTab：三种结果各自明确', () => {
    expect(bindConversationTab('conv-x')).toBe('no-source')

    const draft = openNewConversationTab()
    expect(bindConversationTab('conv-x')).toBe('bound')
    expect(conversationOfTab(draft)).toBe('conv-x')
    // 同一条会话再绑一次：已经有标签了，草稿（此时已不是草稿）不动
    expect(bindConversationTab('conv-x')).toBe('already-open')
  })
})

describe('alignConversationTab：首次挂载不抢焦点', () => {
  it('focus: false 时只补进来，焦点留在原来那颗上', () => {
    openTab('local:1')

    alignConversationTab('conv-a', { focus: false })

    expect(tabOfConversation('conv-a')).not.toBeNull()
    expect(activeTabKey()).toBe('local:1')
  })

  it('草稿正被看着时即便 focus: false 也由草稿接下（它本来就在焦点上）', () => {
    const draft = openNewConversationTab()

    alignConversationTab('conv-a', { focus: false })

    expect(conversationOfTab(draft)).toBe('conv-a')
    expect(activeTabKey()).toBe(draft)
  })
})

describe('staleConversationTabs：会话没了，标签跟着消失', () => {
  it('只挑出指向已消失 / 已归档会话的标签；草稿与工具标签不算', () => {
    const alive = openConversationTab('conv-alive')
    const gone = openConversationTab('conv-gone')
    const draft = openNewConversationTab()
    openTab('local:1')

    const stale = staleConversationTabs(new Set(['conv-alive']))

    expect(stale).toEqual([gone])
    expect(stale).not.toContain(alive)
    expect(stale).not.toContain(draft)
  })
})

describe('单标签模式（手机壳）', () => {
  it('草稿页发消息：还是那一颗标签，不新开', () => {
    setSingleTabMode(true)
    const draft = openNewConversationTab()

    alignConversationTab('conv-new', { sourceTab: { tabKey: draft } })

    expect(allTabKeys()).toEqual([draft])
    expect(conversationOfTab(draft)).toBe('conv-new')
  })

  it('打开别的会话 = 替换当前视图（旧的收起）', () => {
    setSingleTabMode(true)
    openNewConversationTab()

    openConversationTab('conv-a')

    expect(allTabKeys()).toHaveLength(1)
    expect(conversationOfTab(allTabKeys()[0])).toBe('conv-a')
  })
})

describe('清理', () => {
  it('单独关闭标签后立即回收其指向', () => {
    const tab = openConversationTab('conv-a')

    closeTab(tab)

    // 自动清理已由标签集合变化触发；手动再清理不应再找到残留项。
    expect(pruneClosedConversationTabs()).toBe(0)
    expect(conversationOfTab(tab)).toBeUndefined()
  })

  it('resetLayout 清掉所有关闭标签的指向', () => {
    openConversationTab('conv-a')
    openConversationTab('conv-b')
    resetLayout([])

    expect(tabOfConversation('conv-a')).toBeNull()
    expect(tabOfConversation('conv-b')).toBeNull()
    expect(newConversationTabKey()).toBeNull()
    expect(pruneClosedConversationTabs()).toBe(0)
  })
})
