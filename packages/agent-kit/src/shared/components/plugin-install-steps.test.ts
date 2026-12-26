/**
 * 防止「安装插件后台任务」步骤解析回归：终态（done/failed/canceled）时不得残留 running 步骤，
 * 且日志行里的 `[step:N]` 标记展示前必须剥掉。
 */
import { describe, expect, it } from 'vitest'
import type { BackgroundTaskLogLine } from '@fizz/contracts'
import { cleanInstallLogText, resolveInstallStepStates } from './plugin-install-steps'

function lines(...texts: string[]): BackgroundTaskLogLine[] {
  return texts.map((text, index) => ({ at: index + 1, level: 'info', text }))
}

describe('插件安装步骤状态推导', () => {
  it('未收到步骤标记时默认停在第 1 步运行中', () => {
    expect(resolveInstallStepStates('running', lines('准备插件包…'))).toEqual([
      'running',
      'pending',
      'pending',
      'pending'
    ])
  })

  it('装依赖阶段：前两步已完成，第 3 步 running', () => {
    const logs = lines('[step:1] 准备并校验插件包', '[step:2] 写入插件目录', '[step:3] 安装 npm 依赖', 'npm http fetch GET ...')
    expect(resolveInstallStepStates('running', logs)).toEqual(['done', 'done', 'running', 'pending'])
  })

  it('失败与取消时当前步显示 error/canceled，后续步骤仍是 pending，成功时全部 done', () => {
    const logs = lines('[step:1] a', '[step:2] b', '[step:3] c', '失败：npm 报错')
    expect(resolveInstallStepStates('failed', logs)).toEqual(['done', 'done', 'error', 'pending'])
    expect(resolveInstallStepStates('canceled', logs)).toEqual(['done', 'done', 'canceled', 'pending'])
    expect(resolveInstallStepStates('done', logs)).toEqual(['done', 'done', 'done', 'done'])
  })

  it('日志展示剥掉步骤标记前缀', () => {
    expect(cleanInstallLogText('[step:3] 安装 npm 依赖')).toBe('安装 npm 依赖')
    expect(cleanInstallLogText('added 3 packages')).toBe('added 3 packages')
  })
})
