/** 防回归：两端控制与状态独立，旧轮询/单端回包不能覆盖另一端状态。 */
import { describe, expect, it } from 'vitest'
import type { RoleStatus, StatusInfo } from '../shared/types'
import { mergeRoleStatus, processControlState, statusBarState } from './status-bar-state'

const stopped = { running: false, lastError: null }
const bothStopped = { frpc: stopped, frps: stopped, installing: false }

describe('FRP per-process controls', () => {
  it('首次加载不假报已停止也不允许进程操作', () => {
    expect(processControlState(null)).toMatchObject({ label: '加载中…', start: false, stop: false, restart: false })
  })
  it('未运行时允许启动和重启', () => {
    expect(processControlState(stopped)).toMatchObject({ label: '未运行', start: true, stop: false, restart: true })
  })
  it('运行时允许停止和重启但不能重复启动', () => {
    expect(processControlState({ ...stopped, running: true })).toMatchObject({ label: '运行中', start: false, stop: true, restart: true })
  })
  it('RPC 失败后旧快照不再被当作在线状态', () => {
    expect(processControlState({ ...stopped, running: true }, false, false, true))
      .toMatchObject({ label: '状态不可用', running: false, warning: true, start: false, stop: false, restart: false })
  })
  it('共享安装期间禁止进程快捷操作', () => {
    expect(processControlState(stopped, true)).toMatchObject({ start: false, stop: false, restart: false })
  })
  it('只禁用正在操作的一端，另一端仍可启动', () => {
    expect(processControlState(stopped, false, true)).toMatchObject({ label: '操作中…', start: false, restart: false })
    expect(processControlState(stopped)).toMatchObject({ start: true, restart: true })
  })
  it('进程错误不会被简单显示为正常停止', () => {
    expect(processControlState({ ...stopped, lastError: 'frpc exited' })).toMatchObject({ label: '异常', warning: true, start: true })
  })
})
describe('FRP aggregate status', () => {
  it('初始加载和两端停止不同', () => {
    expect(statusBarState(null)).toMatchObject({ label: '加载中…', running: false })
    expect(statusBarState(bothStopped)).toMatchObject({ label: '未运行', running: false })
  })
  it('只运行客户端', () => {
    expect(statusBarState({ ...bothStopped, frpc: { ...stopped, running: true } })).toMatchObject({ label: '仅客户端运行中', running: true })
  })
  it('只运行服务端', () => {
    expect(statusBarState({ ...bothStopped, frps: { ...stopped, running: true } })).toMatchObject({ label: '仅服务端运行中', running: true })
  })
  it('两端同时运行', () => {
    expect(statusBarState({ ...bothStopped, frpc: { ...stopped, running: true }, frps: { ...stopped, running: true } }))
      .toMatchObject({ label: '两端运行中', running: true, warning: false })
  })
  it('一端故障仍报告另一端存活，但不能掩盖错误', () => {
    expect(statusBarState({ ...bothStopped, frpc: { ...stopped, lastError: 'failed' }, frps: { ...stopped, running: true } }))
      .toMatchObject({ label: '异常', running: true, warning: true })
  })
  it('状态读取失败不使用旧在线快照', () => {
    expect(statusBarState({ ...bothStopped, frps: { ...stopped, running: true } }, false, true))
      .toMatchObject({ label: '状态不可用', running: false, warning: true })
  })
  it('汇总展示共享安装状态', () => {
    expect(statusBarState({ ...bothStopped, installing: true })).toMatchObject({ label: '安装中…' })
  })
})
describe('FRP role response merge', () => {
  const frpc: RoleStatus = { role: 'frpc', autoStart: false, ...stopped, pid: null, binaryPath: null, binarySource: null, endpoint: 'localhost:7000', hasToken: true, proxies: [] }
  const frps: RoleStatus = { ...frpc, role: 'frps', endpoint: '0.0.0.0:7000' }
  const previous: StatusInfo = { frpc, frps, hasLegacySettings: false, installing: true, installProgress: { phase: 'downloading', bytes: 10, total: 20 } }
  it('客户端回包保留服务端和共享安装状态，不修改原快照', () => {
    const next = { ...frpc, running: true, pid: 42 }
    expect(mergeRoleStatus(previous, next)).toEqual({ ...previous, frpc: next })
    expect(mergeRoleStatus(previous, next)?.frps).toBe(frps)
    expect(previous.frpc.running).toBe(false)
  })
  it('两个并行控制回包互不覆盖', () => {
    const client = { ...frpc, running: true, pid: 42 }
    const server = { ...frps, running: true, pid: 43 }
    expect(mergeRoleStatus(mergeRoleStatus(previous, server), client)).toEqual({ ...previous, frpc: client, frps: server })
  })
  it('尚无全量快照时不虚构另一端状态', () => {
    expect(mergeRoleStatus(null, frpc)).toBeNull()
  })
})
