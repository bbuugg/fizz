/** 防回归：状态未知不能误报停止，非托管网关不能被快捷操作接管或终止。 */
import { describe, expect, it } from 'vitest'
import { statusBarState } from './status-bar-state'

const stopped = { running: false, managed: false, installing: false, lastError: null, webURL: null }

describe('Magpie status bar policy', () => {
  it('首次加载没有可执行的进程操作', () => {
    expect(statusBarState(null)).toMatchObject({ label: '加载中…', start: false, stop: false, restart: false, models: false, web: false })
  })
  it('已停止的网关允许启动和重启', () => {
    expect(statusBarState(stopped)).toMatchObject({ label: '未运行', start: true, stop: false, restart: true })
  })
  it('只有托管进程允许停止和重启', () => {
    expect(statusBarState({ ...stopped, running: true, managed: true, webURL: 'http://127.0.0.1:3430' }))
      .toMatchObject({ label: '运行中', start: false, stop: true, restart: true, models: true, web: true })
  })
  it('外部网关只允许刷新模型和打开配置的 Web 地址', () => {
    expect(statusBarState({ ...stopped, running: true, webURL: 'http://127.0.0.1:3430' }))
      .toMatchObject({ start: false, stop: false, restart: false, models: true, web: true })
  })
  it('请求失败覆盖旧在线快照并禁止操作', () => {
    expect(statusBarState({ ...stopped, running: true, managed: true }, false, true))
      .toMatchObject({ label: '状态不可用', running: false, warning: true, start: false, stop: false, restart: false, models: false, web: false })
  })
  it('安装期间禁用会改变运行状态的快捷操作', () => {
    expect(statusBarState({ ...stopped, installing: true }))
      .toMatchObject({ label: '安装中…', start: false, stop: false, restart: false, models: false })
  })
  it('操作期间禁用重复提交', () => {
    expect(statusBarState(stopped, true)).toMatchObject({ label: '操作中…', start: false, restart: false })
  })
  it('子进程错误明确显示异常', () => {
    expect(statusBarState({ ...stopped, lastError: 'gateway exited' })).toMatchObject({ label: '异常', warning: true, start: true })
  })
})
