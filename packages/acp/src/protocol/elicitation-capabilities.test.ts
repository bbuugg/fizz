/**
 * 防回归：ACP client 必须在 initialize 显式广告 `elicitation.form`。
 *
 * 规范里「省略 / null / 空对象 = 不支持」，agent 见不到它就压根不会发
 * `elicitation/create`（Claude Code 的 AskUserQuestion 也保持禁用）。少这一项，
 * 协议层再完整也收不到任何提问，卡片自然弹不出来。v1 / v2 的字段名不同，逐个钉住。
 */
import { describe, expect, it } from 'vitest'
import { V1_CLIENT_CAPABILITIES } from './v1'
import { V2_CLIENT_CAPABILITIES } from './v2'

describe('ACP 能力广告', () => {
  it('v1 和 v2 都显式声明 form elicitation，且 v1 保留原有 session 能力', () => {
    expect(V1_CLIENT_CAPABILITIES).toEqual({
      session: { configOptions: {} },
      elicitation: { form: {} }
    })
    expect(V2_CLIENT_CAPABILITIES).toEqual({ elicitation: { form: {} } })
  })
})
