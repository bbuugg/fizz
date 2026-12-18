import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { openBrowserSocket } from '@fizz/agent-client/web-host'
import type {
  BrowserClientMessage,
  BrowserCommand,
  BrowserEvent,
  BrowserFrame,
  BrowserLog,
  BrowserResult,
  BrowserSessionState
} from '@fizz/contracts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard, writeClipboardRich } from '@fizz/agent-kit/shared/lib/clipboard'

export type RequestBrowser = (command: BrowserCommand) => Promise<BrowserResult>

export interface BrowserLogSnapshot {
  logs: BrowserLog[]
  agent?: BrowserLog
}

/**
 * 一个对话会话共享的浏览器连接宿主（ConversationTab 持有，所有浏览器侧栏标签共用）。
 *
 * 引擎的状态 / 帧 / 日志走同一条 WS；每颗侧栏标签只订自己那一份画面与日志，隐藏标签通过
 * `watch(tab, false)` 让后端暂停推流。帧与日志不进 React state（走订阅），避免 30fps 的
 * 画面把整棵对话面板带着重渲染。
 */
export interface BrowserSessionHost {
  state?: BrowserSessionState
  starting: boolean
  reason: string
  /** 本次连接收到过引擎的 closed（浏览器关闭 / 启动失败） */
  closed: boolean
  /** 这个会话的浏览器是否实际启动过（用户点过启动或收到过 state） */
  started: boolean
  start: () => void
  send: (message: BrowserClientMessage) => void
  /** 向指定引擎标签发命令；没有连接 / 指定不了 tab 时直接回 {} */
  request: (tab: number | undefined, command: BrowserCommand) => Promise<BrowserResult>
  /** 告诉后端某颗标签当前是否可见（可见才推帧，隐藏标签暂停 screencast） */
  watch: (tab: number, watching: boolean) => void
  subscribeFrame: (tab: number, listener: (frame: BrowserFrame | undefined) => void) => () => void
  subscribeLogs: (
    tab: number | null,
    listener: (snapshot: BrowserLogSnapshot) => void
  ) => () => void
}

/**
 * 订阅当前会话的浏览器连接。
 *
 * 浏览器面板正被看着（`visible`）时，首次连接就带 `autostart` 自动拉起浏览器：装了内置
 * 浏览器就直接启动，没装由服务端回一条带原因的 `closed`（不会静默下载）。面板在后台
 * （会话标签没显示 / 侧栏停在别的标签）时只订阅、不拉起，避免刷新页面时给每个开过浏览器
 * 标签的会话白起一个 Chromium。用户点「启动浏览器」仍走 `start()` 重连并强制携带 `autostart`。
 */
export function useBrowserSession(
  id: string,
  enabled = true,
  visible = false
): BrowserSessionHost {
  const tr = useT()
  const trRef = useRef(tr)
  trRef.current = tr
  const socket = useRef<ReturnType<typeof openBrowserSocket> | null>(null)
  const gen = useRef(0)
  const pending = useRef(new Map<number, (result?: BrowserResult, error?: string) => void>())
  const [startSeq, setStartSeq] = useState(0)
  const autostartRef = useRef(false)
  /** 当前这条连接是不是已经带过 `autostart`（带过就等结果，别再重复拉起） */
  const autoStartedRef = useRef(false)
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const prevIdRef = useRef(id)
  const [starting, setStarting] = useState(() => enabled && visible)
  const startingRef = useRef(starting)
  startingRef.current = starting
  const [reason, setReason] = useState('')
  const [closed, setClosed] = useState(false)
  const closedRef = useRef(closed)
  closedRef.current = closed
  const [started, setStarted] = useState(false)
  const startedRef = useRef(false)
  const [state, setState] = useState<BrowserSessionState>()
  const stateRef = useRef(state)
  stateRef.current = state
  const prevVisibleRef = useRef(visible)

  const frames = useRef(new Map<number, BrowserFrame>())
  const frameSubs = useRef(new Map<number, Set<(frame: BrowserFrame | undefined) => void>>())
  const logs = useRef<BrowserLog[]>([])
  const agentLog = useRef<BrowserLog | undefined>(undefined)
  const logSubs = useRef(
    new Set<{ tab: number | null; cb: (snapshot: BrowserLogSnapshot) => void }>()
  )
  const highlight = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const desiredWatch = useRef(new Set<number>())

  const clearFrames = useCallback(() => {
    frames.current.clear()
    for (const set of frameSubs.current.values()) set.forEach((cb) => cb(undefined))
  }, [])

  const logSnapshot = useCallback((tab: number | null): BrowserLogSnapshot => {
    return {
      logs:
        tab === null
          ? logs.current.slice()
          : logs.current.filter((entry) => entry.tab === tab),
      agent:
        agentLog.current && (tab === null || agentLog.current.tab === tab)
          ? agentLog.current
          : undefined
    }
  }, [])

  const notifyLogs = useCallback(
    (tab?: number) => {
      for (const entry of [...logSubs.current]) {
        if (tab !== undefined && entry.tab !== null && entry.tab !== tab) continue
        entry.cb(logSnapshot(entry.tab))
      }
    },
    [logSnapshot]
  )

  const markStarted = useCallback(() => {
    if (startedRef.current) return
    startedRef.current = true
    setStarted(true)
  }, [])

  const send = useCallback((msg: BrowserClientMessage) => {
    socket.current?.send(JSON.stringify(msg))
  }, [])

  const request = useCallback(
    (tab: number | undefined, command: BrowserCommand) =>
      new Promise<BrowserResult>((resolve) => {
        if (tab === undefined || !socket.current) return resolve({})
        const request = ++gen.current
        const timer = setTimeout(
          () => pending.current.get(request)?.(undefined, trRef.current('操作超时')),
          35000
        )
        pending.current.set(request, (result, error) => {
          pending.current.delete(request)
          clearTimeout(timer)
          if (error) toast.error(error)
          resolve(result ?? {})
        })
        send({ type: 'command', request, tab, command })
      }),
    [send]
  )

  const watch = useCallback((tab: number, watching: boolean) => {
    if (watching) desiredWatch.current.add(tab)
    else desiredWatch.current.delete(tab)
    socket.current?.send(JSON.stringify({ type: 'watch', tab, watching }))
  }, [])

  const subscribeFrame = useCallback(
    (tab: number, listener: (frame: BrowserFrame | undefined) => void) => {
      let set = frameSubs.current.get(tab)
      if (!set) {
        set = new Set()
        frameSubs.current.set(tab, set)
      }
      set.add(listener)
      listener(frames.current.get(tab))
      return () => {
        const current = frameSubs.current.get(tab)
        if (!current) return
        current.delete(listener)
        if (!current.size) frameSubs.current.delete(tab)
      }
    },
    []
  )

  const subscribeLogs = useCallback(
    (tab: number | null, listener: (snapshot: BrowserLogSnapshot) => void) => {
      const entry = { tab, cb: listener }
      logSubs.current.add(entry)
      listener(logSnapshot(tab))
      return () => {
        logSubs.current.delete(entry)
      }
    },
    [logSnapshot]
  )

  const start = useCallback(() => {
    markStarted()
    autostartRef.current = true
    setStarting(true)
    setReason('')
    setStartSeq((n) => n + 1)
  }, [markStarted])

  useEffect(() => {
    if (!enabled) {
      setState(undefined)
      setStarting(false)
      setReason('')
      setClosed(false)
      setStarted(false)
      startedRef.current = false
      clearTimeout(highlight.current)
      clearFrames()
      logs.current = []
      agentLog.current = undefined
      notifyLogs()
      return
    }
    if (prevIdRef.current !== id) {
      prevIdRef.current = id
      startedRef.current = false
      setStarted(false)
      setStarting(false)
      desiredWatch.current.clear()
    }
    setState(undefined)
    setReason('')
    setClosed(false)
    clearTimeout(highlight.current)
    clearFrames()
    logs.current = []
    agentLog.current = undefined
    notifyLogs()

    const autostart = autostartRef.current || visibleRef.current
    autostartRef.current = false
    autoStartedRef.current = autostart
    setStarting(autostart)
    const connection = openBrowserSocket(id, { autostart })
    socket.current = connection
    const timeout = setTimeout(() => setStarting(false), 20000)
    const clear = (): void => pending.current.forEach((done) => done())
    const closed = (message?: string): void => {
      clear()
      setState(undefined)
      setStarting(false)
      setClosed(true)
      clearFrames()
      if (message) setReason((prev) => prev || message)
    }
    const off = connection.onMessage((raw) => {
      if (typeof raw !== 'string') return
      let msg: BrowserEvent
      try {
        msg = JSON.parse(raw)
      } catch {
        return
      }
      switch (msg.type) {
        case 'closed':
          closed(msg.reason)
          break
        case 'state': {
          const ids = new Set(msg.tabs.map((tab) => tab.id))
          for (const tab of [...frames.current.keys()]) {
            if (ids.has(tab)) continue
            frames.current.delete(tab)
            frameSubs.current.get(tab)?.forEach((cb) => cb(undefined))
          }
          for (const tab of [...desiredWatch.current]) {
            if (!ids.has(tab)) desiredWatch.current.delete(tab)
          }
          setState(msg)
          setStarting(false)
          setClosed(false)
          setReason('')
          markStarted()
          for (const tab of desiredWatch.current) {
            if (ids.has(tab)) {
              connection.send(JSON.stringify({ type: 'watch', tab, watching: true }))
            }
          }
          break
        }
        case 'frame':
          frames.current.set(msg.tab, msg)
          frameSubs.current.get(msg.tab)?.forEach((cb) => cb(msg))
          break
        case 'result':
          pending.current.get(msg.request)?.(msg.result, msg.error)
          break
        case 'clipboard':
          if (!msg.text && !msg.html) break
          void (msg.html
            ? writeClipboardRich({ text: msg.text, html: msg.html })
            : writeClipboard(msg.text)
          ).then(
            () => toast.success(trRef.current('已复制')),
            () => toast.error(trRef.current('复制失败'))
          )
          break
        case 'log': {
          logs.current = [...logs.current.slice(-249), msg.entry]
          if (msg.entry.kind === 'agent') {
            agentLog.current = msg.entry
            clearTimeout(highlight.current)
            highlight.current = setTimeout(() => {
              const tab = agentLog.current?.tab
              agentLog.current = undefined
              notifyLogs(tab)
            }, 1600)
          }
          notifyLogs(msg.entry.tab)
          break
        }
      }
    })
    const detach = connection.onClose(closed)
    return () => {
      clearTimeout(timeout)
      clearTimeout(highlight.current)
      clear()
      off()
      detach()
      connection.close()
      if (socket.current === connection) socket.current = null
    }
  }, [id, enabled, startSeq, clearFrames, notifyLogs, markStarted])

  /**
   * 面板从后台切到前台（切回这个会话 / 侧栏切到浏览器标签）时补一次自动启动。
   *
   * 连接可能是在后台建立的（没带 `autostart`），此时浏览器还没起来：重连一次把
   * `autostart` 带上即可（已有 state / 正在启动 / 已失败关闭都不重来，避免反复拉起）。
   */
  useEffect(() => {
    const wasVisible = prevVisibleRef.current
    prevVisibleRef.current = visible
    if (!enabled || !visible || wasVisible) return
    if (stateRef.current || startingRef.current || closedRef.current || autoStartedRef.current) return
    start()
  }, [enabled, visible, start])

  const connected = Boolean(state?.tabs.length)
  const initialLogTab = state?.tabs[0]?.id
  useEffect(() => {
    if (!connected || initialLogTab === undefined) return
    let current = true
    void request(initialLogTab, { op: 'logs' }).then(({ logs: initial }) => {
      if (!current || !initial) return
      const last = initial.at(-1)?.time ?? 0
      logs.current = [
        ...initial,
        ...logs.current.filter((entry) => entry.time > last)
      ].slice(-250)
      notifyLogs()
    })
    return () => {
      current = false
    }
  }, [connected, initialLogTab, request, notifyLogs])

  return useMemo(
    () => ({
      state,
      starting,
      reason,
      closed,
      started,
      start,
      send,
      request,
      watch,
      subscribeFrame,
      subscribeLogs
    }),
    [
      state,
      starting,
      reason,
      closed,
      started,
      start,
      send,
      request,
      watch,
      subscribeFrame,
      subscribeLogs
    ]
  )
}
