/** 防回归：状态栏不得用旧在线状态放行操作，安装或控制期间不重复启停进程。 */
import { describe, expect, it } from 'vitest'
import { statusBarState } from './status-bar-state'

const stopped = { running: false, installing: false, lastError: null }

describe('FRP status bar policy', () => {
  it('首次加载不假报已停止也不允许进程操作', () => {
    expect(statusBarState(null)).toMatchObject({ label: '加载中…', start: false, stop: false, restart: false })
  })
  it('未运行时允许启动和重启', () => {
    expect(statusBarState(stopped)).toMatchObject({ label: '未运行', start: true, stop: false, restart: true })
  })
  it('运行时允许停止和重启但不能重复启动', () => {
    expect(statusBarState({ ...stopped, running: true })).toMatchObject({ label: '运行中', start: false, stop: true, restart: true })
  })
  it('RPC 失败后旧快照不再被当作在线状态', () => {
    expect(statusBarState({ ...stopped, running: true }, false, true))
      .toMatchObject({ label: '状态不可用', running: false, warning: true, start: false, stop: false, restart: false })
  })
  it('安装期间禁止进程快捷操作', () => {
    expect(statusBarState({ ...stopped, installing: true })).toMatchObject({ label: '安装中…', start: false, stop: false, restart: false })
  })
  it('操作期间禁用重复提交', () => {
    expect(statusBarState(stopped, true)).toMatchObject({ label: '操作中…', start: false, restart: false })
  })
  it('进程错误不会被简单显示为正常停止', () => {
    expect(statusBarState({ ...stopped, lastError: 'frpc exited' })).toMatchObject({ label: '异常', warning: true, start: true })
  })
})
