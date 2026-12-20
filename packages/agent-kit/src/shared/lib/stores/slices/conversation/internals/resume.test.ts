/** 防回归：页面冻结期间服务端已出列的队列，恢复前台后必须对账清除本地旧副本。 */
import { describe, expect, it, vi } from 'vitest'
import { resumeConversationSlices } from './resume'

function makeState(queue: unknown[] = [{ id: 'queued' }]) {
  const state = {
    slices: { conv: { reconnectNotice: null as unknown, droppedRound: null as unknown, queuedMessages: queue } },
    runningConversations: {} as Record<string, boolean>,
    reconnectRun: vi.fn(async () => false),
    reconcileDroppedRun: vi.fn(async () => false),
    refreshConversationQueue: vi.fn(async (_id: string) => {}),
    pump: vi.fn(async () => {}),
  }
  return state
}

describe('resumeConversationSlices', () => {
  it('refreshes the authoritative queue and does not pump a stale item consumed while asleep', async () => {
    const state = makeState()
    state.refreshConversationQueue.mockImplementation(async () => {
      state.slices.conv.queuedMessages = []
    })
    resumeConversationSlices(() => state)
    await vi.waitFor(() => expect(state.refreshConversationQueue).toHaveBeenCalledWith('conv'))
    expect(state.pump).not.toHaveBeenCalled()
    expect(state.slices.conv.queuedMessages).toEqual([])
  })

  it('waits for an in-flight run recovery before queue refresh and pumps only remaining idle work', async () => {
    const state = makeState()
    state.slices.conv.reconnectNotice = { attempt: 1 }
    let finishRecovery!: (value: boolean) => void
    state.reconnectRun.mockReturnValue(new Promise((resolve) => { finishRecovery = resolve }))
    const order: string[] = []
    state.refreshConversationQueue.mockImplementation(async () => { order.push('queue') })
    state.pump.mockImplementation(async () => { order.push('pump') })

    resumeConversationSlices(() => state)
    expect(state.refreshConversationQueue).not.toHaveBeenCalled()
    finishRecovery(true)
    await vi.waitFor(() => expect(state.pump).toHaveBeenCalledWith('conv'))
    expect(order).toEqual(['queue', 'pump'])
  })
})
