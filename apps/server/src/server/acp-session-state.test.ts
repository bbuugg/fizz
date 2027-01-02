/** 防回归：模型换档清除已失效的思考档，未知配置不误清，空闲通知也要持久化且不串会话。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AcpConfigOptionState, AcpModesState, AcpThoughtLevelState } from '@fizz/acp/session-types'

const mock = vi.hoisted(() => ({
  snapshot: vi.fn(), listen: vi.fn(), getConversation: vi.fn(), save: vi.fn()
}))
vi.mock('@fizz/acp', () => ({ getAcpSessionSnapshot: mock.snapshot, setAcpSessionConfigListener: mock.listen }))
vi.mock('@/lib/server/state', () => ({ domain: { getConversation: mock.getConversation, setAcpSessionState: mock.save } }))
import { mergeAcpModes, mergeAcpOptions, mergeAcpThoughtLevel, refreshAcpSessionState } from './acp-session-state'

const thought = (values = ['low', 'high'], current = values[0]): AcpThoughtLevelState => ({
  configId: 'effort', current, options: values.map((value) => ({ value, name: value }))
})
beforeEach(() => {
  vi.clearAllMocks()
  mock.getConversation.mockReturnValue({ id: 'conv', backend: 'acp', configId: 'agent', acpThoughtLevel: thought(['low', 'high'], 'high') })
})

describe('ACP 配置快照合并', () => {
  it('原档仍有效时保留用户选择；失效时采用新模型当前档', () => {
    expect(mergeAcpThoughtLevel(thought(['low', 'high'], 'high'), thought())?.current).toBe('high')
    expect(mergeAcpThoughtLevel(thought(['low', 'high'], 'high'), thought(['medium', 'max']))?.current).toBe('medium')
  })
  it('没收到完整配置与完整配置明确缺项是两种状态', () => {
    const prev = thought()
    expect(mergeAcpThoughtLevel(prev, null)).toBe(prev)
    expect(mergeAcpThoughtLevel(prev, null, true)).toBeUndefined()
    const mode: AcpModesState = { configId: 'mode', available: [{ id: 'build' }], current: 'build' }
    expect(mergeAcpModes(mode, null, true)).toBeUndefined()
  })
  it('完整配置没有 mode 时清除历史 Session Modes，保留有效的思考档选择', () => {
    const acpModes = { available: [{ id: 'high' }], current: 'high' }
    expect(mergeAcpModes(acpModes as AcpModesState, null, false)).toBeUndefined()
    mock.getConversation.mockReturnValue({ backend: 'acp', configId: 'agent', acpModes, acpThoughtLevel: thought() })
    mock.snapshot.mockReturnValue({ modes: null, thoughtLevel: thought(['low', 'high'], 'high'), configOptionsKnown: true })
    refreshAcpSessionState('conv', 'agent')
    expect(mock.save).toHaveBeenCalledWith('conv', { acpModes: null, acpThoughtLevel: thought() })
  })
  it('完整配置没有思考档时显式清除落盘旧值，并订阅后续通知', () => {
    mock.snapshot.mockReturnValue({ modes: null, thoughtLevel: null, configOptionsKnown: true })
    refreshAcpSessionState('conv', 'agent')
    expect(mock.save).toHaveBeenCalledWith('conv', { acpThoughtLevel: null })
    expect(mock.listen).toHaveBeenCalledWith('agent', 'conv', expect.any(Function))
    mock.snapshot.mockReturnValue({ modes: null, thoughtLevel: thought(['medium', 'max']), configOptionsKnown: true })
    mock.listen.mock.calls[0][2]()
    expect(mock.save).toHaveBeenLastCalledWith('conv', { acpThoughtLevel: thought(['medium', 'max']) })
  })
  it('未知配置保留旧值，错误 agent 的通知不能写入此会话', () => {
    mock.snapshot.mockReturnValue({ modes: null, thoughtLevel: null, configOptionsKnown: false })
    refreshAcpSessionState('conv', 'agent')
    expect(mock.save).toHaveBeenCalledWith('conv', { acpThoughtLevel: thought(['low', 'high'], 'high') })
    mock.save.mockClear()
    refreshAcpSessionState('conv', 'different-agent')
    expect(mock.save).not.toHaveBeenCalled()
  })
  it('模式名字跟着 agent 最新清单走，老通道不会把旧名字带回来', () => {
    const prev: AcpModesState = {
      configId: 'mode', name: 'Old', available: [{ id: 'build' }], current: 'build',
    }
    expect(mergeAcpModes(prev, { ...prev, name: 'Session Mode' })?.name).toBe('Session Mode')
    expect(mergeAcpModes(prev, { configId: 'mode', available: [{ id: 'build' }], current: 'build' })?.name)
      .toBeUndefined()
  })
  it('思考档名字同样跟 agent 最新清单走', () => {
    const prev: AcpThoughtLevelState = {
      configId: 'effort', name: 'Old', current: 'low',
      options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }],
    }
    expect(
      mergeAcpThoughtLevel(prev, { ...prev, name: 'Reasoning effort' })?.name
    ).toBe('Reasoning effort')
  })
  it('其它配置项同样保留用户选择，失效值回落 agent 当前值', () => {
    const sandbox = (current = 'local'): AcpConfigOptionState => ({
      configId: 'sandbox', name: 'Sandbox', kind: 'select', current,
      options: [{ value: 'local', name: 'Local' }, { value: 'full', name: 'Full' }],
    })
    const prev = { options: [sandbox('full')] }
    expect(mergeAcpOptions(prev, [sandbox('local')])?.options[0].current).toBe('full')
    expect(
      mergeAcpOptions(prev, [{ ...sandbox('local'), options: [{ value: 'local', name: 'Local' }] }])
        ?.options[0].current
    ).toBe('local')
    expect(mergeAcpOptions(prev, null)).toBe(prev)
    expect(mergeAcpOptions(prev, null, true)).toBeUndefined()
    expect(mergeAcpOptions(prev, [])).toBe(prev)
    expect(mergeAcpOptions(prev, [], true)).toBeUndefined()
  })
  it('刷新时把其它配置项一并写回会话', () => {
    const options: AcpConfigOptionState[] = [
      { configId: 'multitask', name: 'Multitask', kind: 'boolean', current: true, options: [] },
    ]
    mock.snapshot.mockReturnValue({ modes: null, thoughtLevel: null, options, configOptionsKnown: true })
    refreshAcpSessionState('conv', 'agent')
    expect(mock.save).toHaveBeenCalledWith(
      'conv',
      expect.objectContaining({ acpOptions: { options } })
    )
  })
})
