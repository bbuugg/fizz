/**
 * 防回归：协调者 prompt 必须把 `terminalAgents` 说成「实时快照」并要求本轮重新查询。
 *
 * 真实事故：用户在侧栏手动开了 4 个终端并启动 CLI agent，随后让主 Agent 派活；
 * 主 Agent 复用了上一轮（当时确实为空）的 `worker_list` 结果，直接回答「terminalAgents 为空」，
 * 还重新 `worker_start` 拉起了同类 agent 而不是 `worker_adopt` 接管。
 * 工具本身没错——错在提示词没有告诉模型这个列表会变、必须现查。
 */
import { describe, expect, it } from 'vitest'
import { ORCHESTRATION_HINT, buildOrchestrationTools } from './worker-tools'

describe('orchestration worker tool guidance', () => {
  it('hint says terminalAgents is live state and must be re-queried in the current turn', () => {
    expect(ORCHESTRATION_HINT).toMatch(/terminalAgents/)
    expect(ORCHESTRATION_HINT).toMatch(/CURRENT turn/)
    expect(ORCHESTRATION_HINT).toMatch(/never answer from or reuse/i)
  })

  it('hint tells the coordinator to adopt existing terminal agents before worker_start', () => {
    expect(ORCHESTRATION_HINT).toMatch(/worker_adopt/)
    expect(ORCHESTRATION_HINT).toMatch(/worker_start[\s\S]*worker_list|worker_list[\s\S]*worker_start/)
  })

  it('worker_list / worker_start / worker_adopt descriptions carry the same rule', () => {
    const tools = buildOrchestrationTools({
      start: async () => null,
      list: async () => null,
      adopt: async () => null,
      dispatch: async () => null,
      wait: async () => null,
      send: async () => null,
      stop: async () => null,
      agents: async () => null
    })
    expect(tools.worker_list?.description).toMatch(/LIVE snapshot/i)
    expect(tools.worker_list?.description).toMatch(/current turn/i)
    expect(tools.worker_start?.description).toMatch(/worker_list in the current turn/i)
    expect(tools.worker_start?.description).toMatch(/worker_adopt/)
    expect(tools.worker_adopt?.description).toMatch(/worker_list in the current turn/i)
  })
})
