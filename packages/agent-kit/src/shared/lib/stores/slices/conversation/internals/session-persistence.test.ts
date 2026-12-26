/** 防回归：首发重复提交提示必须跟随界面语言，且不能重复创建会话。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getLanguage, setLanguage, t } from '@fizz/i18n'
import { createSessionPersistence } from './session-persistence'
import type { ConvCore } from './context'

const language = getLanguage()
afterEach(() => setLanguage(language))

describe('首发持久化提示', () => {
  it.each([
    ['zh', '正在创建会话，请稍候…'],
    ['en', 'Creating conversation. Please wait…'],
  ] as const)('%s 界面显示对应语言', async (language, message) => {
    setLanguage(language)
    const state = { getApi: () => ({}), sessionIdsByTab: { tab: 'session' },
      localSessions: { session: { sessionId: 'session', persistence: 'creating' } },
      setError: vi.fn(), newConversation: vi.fn(),
    }
    const ensure = createSessionPersistence({ get: () => state } as unknown as ConvCore)
    expect(await ensure('tab')).toBeNull()
    expect(state.setError).toHaveBeenCalledWith(message)
    expect(state.newConversation).not.toHaveBeenCalled()
  })

  it('恢复和冲突提示都有英文文案', () => {
    setLanguage('en')
    for (const key of ['会话 ID 已被使用', '创建会话未完成，请重试', '会话已发生变化，请检查配置后重试']) {
      expect(t(key)).not.toBe(key)
    }
  })
})
