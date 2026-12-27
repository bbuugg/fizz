/**
 * 视频会议插件 —— **前端半**（服务端半在 `index.ts` / `hub.ts`）。
 *
 * 构建：`node scripts/build-plugin-client.mjs plugins/meet`，产出 `client.js`（别手改）。
 *
 * 只声明一个页面（`plugin.json` 的 `client.surfaces` 仅 `main` 一面），内部用 `session`
 * 状态在「大厅 / 会议室」两个组件间切换：
 * - `session === null` → 房间卡片列表，选中房间或手动输入房间号后确认加入；
 * - `session !== null` → 会议室（mesh 视频网格 + 屏幕共享 + 聊天 + 文件互传）。
 *
 * 单页面取舍：不再支持同时打开多个房间标签；离开会议回到大厅只换本地状态、不重建插件宿主。
 * 非活动标签宿主只切 `hidden` 不卸载，所以切去别的标签跟 AI 聊天时会议仍在继续。
 */
import * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { messages } from '../locales'
export { messages }
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import {
  DEFAULT_MAX_ROOM_SIZE,
  MAX_ROOM_PASSWORD_CHARS,
  buildSignalingSocketUrl,
  normalizeRoomId,
  normalizeSignalingUrl,
  type IceServerConfig,
  type RoomSummary
} from '../shared/protocol'
import {
  MeshMeetingClient,
  type MeetingMessage,
  type MeetingSnapshot,
  type PeerSnapshot
} from '../shared/rtc-client'
import { createBrowserMeetingSocket, watchSignalingRooms } from './signaling'
import './meeting.css'

interface EmbeddedServerStatus {
  enabled: boolean
  running: boolean
  host: string
  port: number
  error: string | null
}

interface MeetingConfig {
  /** 外部信令服务器地址（已规范化）；空串 = 使用 Fizz 同源内置信令 */
  signalingUrl: string
  signalingToken: string
  iceServers: IceServerConfig[]
  maxRoomSize: number
  embeddedServer: EmbeddedServerStatus
}

const FALLBACK_CONFIG: MeetingConfig = {
  signalingUrl: '',
  signalingToken: '',
  iceServers: [],
  maxRoomSize: DEFAULT_MAX_ROOM_SIZE,
  embeddedServer: { enabled: false, running: false, host: '', port: 0, error: null }
}

const NAME_STORAGE_KEY = 'fizz.meet.displayName'
/** 本地画面在舞台内全屏里的占位 id（远端 peer id 是服务端分配的 hex，不会撞） */
const LOCAL_TILE_ID = '__local__'

function loadSavedName(): string {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name)
  } catch {
    // 隐私模式禁用 localStorage 时忽略
  }
}

function randomRoomId(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  let s = ''
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return `room-${s}`
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

const ICONS = {
  plus: <path d="M5 12h14M12 5v14" />,
  refresh: <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />,
  mic: <><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /></>,
  micOff: <><line x1="2" y1="2" x2="22" y2="22" /><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" /><path d="M5 10v2a7 7 0 0 0 12 5" /><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" /><path d="M9 9v3a3 3 0 0 0 5.12 2.12" /><line x1="12" y1="19" x2="12" y2="22" /></>,
  video: <><path d="m22 8-6 4 6 4V8Z" /><rect x="2" y="6" width="14" height="12" rx="2" /></>,
  videoOff: <><path d="M10.66 6H14a2 2 0 0 1 2 2v2.5l5-3v9M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2" /><line x1="2" y1="2" x2="22" y2="22" /></>,
  screen: <><rect x="2" y="3" width="20" height="14" rx="2" /><line x1="8" y1="21" x2="16" y2="21" /><line x1="12" y1="17" x2="12" y2="21" /></>,
  leave: <><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" /><line x1="22" y1="2" x2="2" y2="22" /></>,
  send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>,
  chat: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  clip: <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />,
  download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>,
  close: <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>,
  copy: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
  sliders: <><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></>,
  expand: <><polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></>,
  collapse: <><polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" /><line x1="14" y1="10" x2="21" y2="3" /><line x1="3" y1="21" x2="10" y2="14" /></>
}

function Icon({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden
    >
      {ICONS[name]}
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 大厅
// ---------------------------------------------------------------------------


function LobbyView({
  ctx,
  config,
  onEnter
}: {
  ctx: any
  config: MeetingConfig
  onEnter: (room: string, name: string, password: string) => void
}) {
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const configRef = useRef(config)
  configRef.current = config
  const { t } = ctx.i18n
  const [joinOpen, setJoinOpen] = useState(false)
  const [name, setName] = useState(() => loadSavedName())
  const [room, setRoom] = useState('')
  const [password, setPassword] = useState('')
  const [roomInvalid, setRoomInvalid] = useState(false)
  const [rooms, setRooms] = useState<RoomSummary[]>([])
  const [capacity, setCapacity] = useState(Infinity)
  const [loadingRooms, setLoadingRooms] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const watchRef = useRef<ReturnType<typeof watchSignalingRooms> | null>(null)
  const watchFailedRef = useRef(false)

  const refreshRooms = async (): Promise<void> => {
    setLoadingRooms(true)
    setLoadFailed(false)
    const cfg = configRef.current
    if (cfg.signalingUrl) {
      // 外部信令模式：订阅连接保持不断开，刷新只是重新请求一次（未就绪时立即重连）
      const watch = watchRef.current
      if (watch) watch.refresh()
      else setLoadingRooms(false)
      return
    }
    try {
      const res = await ctxRef.current.rpc('listRooms')
      if (!Array.isArray(res?.rooms)) throw new Error('Invalid listRooms response')
      setRooms(res.rooms)
      setCapacity(res.maxRoomSize ?? Infinity)
    } catch {
      setLoadFailed(true)
      ctxRef.current.notify?.error?.(t('房间列表加载失败，请刷新重试。'))
    } finally {
      setLoadingRooms(false)
    }
  }

  useEffect(() => {
    const cfg = configRef.current
    if (!cfg.signalingUrl) {
      void refreshRooms()
      return
    }
    // 外部信令模式：保持一份房间列表订阅，房间新建 / 人数变化 / 回收由服务器主动推送
    const url = buildSignalingSocketUrl(cfg.signalingUrl, {
      token: cfg.signalingToken || undefined
    })
    const watch = watchSignalingRooms(url, {
      onRooms: (res) => {
        watchFailedRef.current = false
        setLoadFailed(false)
        setLoadingRooms(false)
        setRooms(res.rooms)
        setCapacity(res.maxRoomSize ?? cfg.maxRoomSize)
      },
      onError: () => {
        setLoadingRooms(false)
        setLoadFailed(true)
        if (!watchFailedRef.current) {
          watchFailedRef.current = true
          ctxRef.current.notify?.error?.(
            ctxRef.current.i18n.t('房间列表加载失败，请刷新重试。')
          )
        }
      }
    })
    watchRef.current = watch
    return () => {
      watch.close()
      if (watchRef.current === watch) watchRef.current = null
    }
  }, [])

  const updateRoom = (id: string): void => {
    setRoom(id)
    setRoomInvalid(false)
  }

  const openJoin = (id = ''): void => {
    updateRoom(id)
    setPassword('')
    setJoinOpen(true)
    if (insecureHttp) ctx.notify?.error?.(t('请使用 HTTPS、localhost 或桌面端访问，以启用摄像头和麦克风。'))
  }

  const join = (): void => {
    const id = normalizeRoomId(room)
    if (!id) {
      setRoomInvalid(true)
      ctx.notify?.error?.(t('房间号需为 1–64 位、不含空格的字符（如 team-01）'))
      return
    }
    if (password.length > MAX_ROOM_PASSWORD_CHARS) {
      ctx.notify?.error?.(t('房间密码最多 64 个字符'))
      return
    }
    const nick = name.trim() || t('成员')
    saveName(nick)
    onEnter(id, nick, password)
  }

  const insecureHttp =
    typeof window !== 'undefined' &&
    window.location &&
    !window.isSecureContext &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'

  return (
    <div className="fm-root">
      <header className="fm-lobby-head">
        <h2 className="fm-title">{t('房间列表')}</h2>
        <Button variant="ghost" size="icon-sm" aria-label={t('刷新房间列表')} title={t('刷新房间列表')}
          disabled={loadingRooms} onClick={() => void refreshRooms()}>
          <Icon name="refresh" />
        </Button>
        <Button onClick={() => openJoin()}><Icon name="plus" />{t('加入房间')}</Button>
      </header>
      <div className="fm-lobby-wrap" aria-busy={loadingRooms}>
        {rooms.length ? (
          <div className="fm-room-grid">
            {rooms.map(item => {
              const full = item.count >= capacity
              return (
                <article className="fm-room-card" key={item.id}>
                  <header className="fm-section-head">
                    <span className="fm-mark"><Icon name="video" size={19} /></span>
                    <span className="fm-status" data-status="connected">{t('{count} 人在线', { count: item.count })}</span>
                  </header>
                  <h3 className="fm-truncate" title={item.id}>{item.id}</h3>
                  <footer className="fm-section-head">
                    <span className="fm-hint">
                      {item.hasPassword ? `${t('需要密码')} · ` : ''}
                      {t('{time} 开始', { time: formatTime(item.startedAt) })}
                    </span>
                    <Button size="sm" variant="secondary" disabled={full} aria-label={`${t(full ? '已满员' : '加入')} ${item.id}`}
                      onClick={() => openJoin(item.id)}>{t(full ? t("已满员") : t("加入"))}</Button>
                  </footer>
                </article>
              )
            })}
          </div>
        ) : loadFailed ? (
          <div className="fm-empty" role="status">
            <span className="fm-mark"><Icon name="video" size={24} /></span>
            <strong>{t('房间列表加载失败')}</strong>
            <p className="fm-hint">{t('可直接点击「加入房间」输入房间号加入会议。')}</p>
          </div>
        ) : (
          <div className="fm-empty" role="status">
            <span className="fm-mark"><Icon name="video" size={24} /></span>
            {loadingRooms ? t('正在获取房间列表…') : <>
              <strong>{t('暂无进行中的会议')}</strong>
              <p className="fm-hint">{t('点击「加入房间」，输入或随机生成房间号即可发起会议。')}</p>
            </>}
          </div>
        )}
      </div>
      <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{t('加入房间')}</DialogTitle></DialogHeader>
          <form className="fm-join-form" onSubmit={e => { e.preventDefault(); join() }}>
            <p className="fm-hint">{t('输入已有房间号，或随机生成房间号发起会议。')}</p>
            <div className="fm-field">
              <label className="fm-label" htmlFor="fm-name">{t('你的昵称')}</label>
              <Input
                id="fm-name"
                variant="muted"
                value={name}
                placeholder={t('留空时显示为「成员」')}
                onChange={e => setName(e.target.value)}
              />
            </div>
            <div className="fm-field">
              <div className="fm-section-head">
                <label className="fm-label" htmlFor="fm-room">{t('房间号')}</label>
                <Button type="button" variant="bare" size="xs" onClick={() => updateRoom(randomRoomId())}>
                  {t('随机生成')}
                </Button>
              </div>
              <Input
                id="fm-room"
                variant="muted"
                value={room}
                placeholder={t('例如 team-01')}
                aria-invalid={roomInvalid}
                onChange={e => updateRoom(e.target.value)}
              />
            </div>
            <div className="fm-field">
              <label className="fm-label" htmlFor="fm-password">{t('房间密码（可选）')}</label>
              <Input
                id="fm-password"
                variant="muted"
                type="password"
                value={password}
                maxLength={MAX_ROOM_PASSWORD_CHARS}
                autoComplete="new-password"
                placeholder={t('留空则无需密码')}
                onChange={e => setPassword(e.target.value)}
              />
              <p className="fm-hint">{t('创建新房间时填写即启用加密；加入已有加密房间需输入相同密码。')}</p>
            </div>
            <DialogFooter>
              <Button type="button" data-dialog-dismiss variant="ghost" onClick={() => setJoinOpen(false)}>{t('取消')}</Button>
              <Button type="submit">{t('进入会议')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 会议室
// ---------------------------------------------------------------------------

interface RoomParams {
  room: string
  name: string
  password: string
  ctx: any
  config: MeetingConfig
  onBackToLobby: () => void
}

function VideoTile({
  stream,
  name,
  audio,
  video,
  screen,
  muted,
  mirror,
  connState,
  isLocal,
  sinkId,
  fullscreen,
  onToggleFullscreen,
  t
}: {
  t: (key: string, vars?: Record<string, string | number>) => string
  stream: MediaStream | null
  name: string
  audio: boolean
  video: boolean
  screen: boolean
  muted: boolean
  mirror?: boolean
  connState?: string
  isLocal?: boolean
  sinkId?: string
  /** 会议舞台内放大：隐藏其他参会者画面，只保留这一格 */
  fullscreen?: boolean
  onToggleFullscreen?: () => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream ?? null
    if (stream) void el.play().catch(() => undefined)
  }, [stream, video, screen])

  // 扬声器切换：setSinkId 只有部分浏览器支持（iOS Safari 等不支持就静默用系统默认输出）
  useEffect(() => {
    const el = videoRef.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null
    if (!el || !sinkId || typeof el.setSinkId !== 'function') return
    void el.setSinkId(sinkId).catch(() => undefined)
  }, [sinkId, stream])

  const isFullscreen = Boolean(fullscreen)
  const toggleFullscreen = (): void => {
    onToggleFullscreen?.()
  }

  const hasPicture = video || screen
  const initial = (name.trim().slice(0, 1) || t("人")).toUpperCase()

  return (
    <div
      className="fm-tile"
      data-picture={hasPicture}
      data-fullscreen={isFullscreen}
      onDoubleClick={toggleFullscreen}
      title={isFullscreen ? t("双击退出全屏") : t("双击全屏")}
    >
      <button
        type="button"
        className="fm-tile-fs-btn"
        aria-label={isFullscreen ? t("退出全屏") : t("全屏")}
        title={isFullscreen ? t("退出全屏") : t("全屏")}
        onClick={(e) => {
          e.stopPropagation()
          toggleFullscreen()
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Icon name={isFullscreen ? 'collapse' : 'expand'} size={15} />
      </button>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        className={mirror && !screen ? 'fm-video fm-video-mirror' : 'fm-video'}
      />
      {!hasPicture && (
        <div className="fm-avatar-layer">
          <div className="fm-avatar-circle">{initial}</div>
        </div>
      )}
      <div className="fm-tile-bar">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {name}
          {screen ? t("（共享屏幕）") : ''}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {!audio && <Icon name="micOff" size={13} />}
          {!isLocal && connState && connState !== 'connected' && connState !== 'failed' && (
          <span>{connState}</span>
          )}
        </span>
      </div>
    </div>
  )
}

function FileMessageCard({ message, onSave, t }: { message: Extract<MeetingMessage, { kind: 'file' }>; onSave: (id: string) => void; t: (key: string, vars?: Record<string, string | number>) => string }) {
  const percent = Math.round((message.progress ?? 0) * 100)
  const statusText =
    message.status === 'done'
      ? t("已完成")
      : message.status === 'sending'
        ? t("发送中 {percent}%", { percent: percent })
        : message.status === 'receiving' ? t("接收中 {percent}%", { percent: percent }) : null
  return (
    <div className="fm-file-card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Icon name="file" size={20} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {message.fileName}
          </div>
          <div className="fm-muted" style={{ fontSize: 11 }}>{formatBytes(message.fileSize)}</div>
        </div>
      </div>
      {(message.status === 'sending' || message.status === 'receiving') && (
        <div className="fm-progress-track">
          <div className="fm-progress-bar" style={{ width: `${percent}%` }} />
        </div>
      )}
      {statusText && <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="fm-muted" style={{ fontSize: 11 }}>
          {statusText}
        </span>
        {message.status === 'done' && (
          <Button size="sm" variant="outline" onClick={() => onSave(message.id)}>
            <Icon name="download" size={13} />{' '}{t("保存")}{' '}</Button>
        )}
      </div>}
    </div>
  )
}

/** 「系统默认」用哨兵值：Base UI Select 对空串选项支持不可靠，统一在边界映射回 `''` */
const DEFAULT_DEVICE_VALUE = '__default__'

function DeviceSelect({
  label,
  value,
  options,
  onChange,
  t
}: {
  t: (key: string, vars?: Record<string, string | number>) => string
  label: string
  value: string
  options: Array<{ deviceId: string; label: string }>
  onChange: (deviceId: string) => void
}) {
  const list = [...options]
  if (value && !list.some((o) => o.deviceId === value)) {
    list.unshift({ deviceId: value, label: t("上次选择的设备（当前已拔出）") })
  }
  const items: Record<string, string> = { [DEFAULT_DEVICE_VALUE]: t("系统默认") }
  for (const o of list) items[o.deviceId] = o.label
  return (
    <div className="fm-device-row">
      <span className="fm-label" style={{ margin: 0 }}>{label}</span>
      <Select
        value={value || DEFAULT_DEVICE_VALUE}
        items={items}
        onValueChange={(next: string) => onChange(next === DEFAULT_DEVICE_VALUE ? '' : next)}
      >
        <SelectTrigger variant="muted" className="h-9 w-full min-w-0 overflow-hidden text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_DEVICE_VALUE}>{t("系统默认")}</SelectItem>
          {list.map((o) => (
            <SelectItem key={o.deviceId} value={o.deviceId}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function DeviceDialog({
  open,
  snap,
  clientRef,
  onOpenChange,
  t
}: {
  t: (key: string, vars?: Record<string, string | number>) => string
  open: boolean
  snap: MeetingSnapshot
  clientRef: React.RefObject<MeshMeetingClient | null>
  onOpenChange: (open: boolean) => void
}) {
  const [probing, setProbing] = useState(false)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("音视频设备")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <DeviceSelect
            t={t}
            label={t("麦克风")}
            value={snap.selectedAudioId}
            options={snap.audioInputs}
            onChange={(id) => void clientRef.current?.selectAudioInput(id)}
          />
          {snap.canSelectSpeaker && (
            <DeviceSelect
              t={t}
            t={t}
              label={t("扬声器（远端声音输出）")}
              value={snap.selectedSinkId}
              options={snap.audioOutputs}
              onChange={(id) => clientRef.current?.selectAudioOutput(id)}
            />
          )}
          <DeviceSelect
            t={t}
            label={t("摄像头")}
            value={snap.selectedVideoId}
            options={snap.videoInputs}
            onChange={(id) => void clientRef.current?.selectVideoInput(id)}
          />
          <p className="fm-hint">{' '}{t("设备插拔会自动刷新；切换设备不断开当前通话。选好后本机会记住你的偏好。")}{' '}</p>
        </div>
        <DialogFooter className="pt-1">
          <Button
            variant="outline"
            size="sm"
            disabled={probing}
            onClick={() => {
              setProbing(true)
              void clientRef.current?.probeDevices().finally(() => setProbing(false))
            }}
          >
            {probing ? t("正在读取…") : t("授权并读取完整设备名")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void clientRef.current?.refreshDevices()}>{' '}{t("刷新列表")}{' '}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RoomView({ room, name, password, ctx, config, onBackToLobby }: RoomParams) {
  const t = ctx.i18n.t
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const clientRef = useRef<MeshMeetingClient | null>(null)
  const [snap, setSnap] = useState<MeetingSnapshot | null>(null)
  const [epoch, setEpoch] = useState(0)
  const [left, setLeft] = useState(false)
  const [deviceOpen, setDeviceOpen] = useState(false)
  /** 舞台内全屏的画面（`local` 或 peer id）；其他参会者画面隐藏 */
  const [focusedTile, setFocusedTile] = useState<string | null>(null)
  const [chatOpen, setChatOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 900)
  const [draft, setDraft] = useState('')
  const [unread, setUnread] = useState(0)
  const listRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setLeft(false)
    const external = config.signalingUrl
    const client = new MeshMeetingClient({
      room,
      name,
      password,
      iceServers: config.iceServers,
      openSocket: (query) =>
        external
          ? createBrowserMeetingSocket(
              buildSignalingSocketUrl(external, {
                token: config.signalingToken || undefined,
                query
              })
            )
          : ctxRef.current.openSocket(query),
      onChange: (next) => setSnap(next),
      onNotice: (kind, text, params) => ctxRef.current.notify?.[kind]?.(ctxRef.current.i18n.t(text, params))
    })
    clientRef.current = client
    client.start()
    return () => {
      client.leave()
      if (clientRef.current === client) clientRef.current = null
    }
  }, [room, name, password, epoch, config])

  const msgCount = snap?.messages.length ?? 0
  const lastMsgKey = snap?.messages[msgCount - 1]?.id
  useEffect(() => {
    if (chatOpen) {
      setUnread(0)
      const el = listRef.current
      if (el) el.scrollTop = el.scrollHeight
    } else {
      setUnread((n) => n + 1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgCount, lastMsgKey, chatOpen])

  const doLeave = (): void => {
    clientRef.current?.leave()
    clientRef.current = null
    setLeft(true)
  }

  const doSendChat = (): void => {
    const client = clientRef.current
    if (!client || !draft.trim()) return
    if (client.sendChat(draft)) setDraft('')
  }

  /**
   * 发送文件用显式声明全类型通配的 `<input type="file">`（避免裸 input 空 accept 被当相册）：
   * - 部分安卓 WebView / 移动浏览器会把空 accept 解析成相册选择器；
   * - 不借道宿主 `pickFiles()`：手机端它底层也是无 accept 的裸 input，且会先把整文件读成内存数组，
   *   而这里保留 `File` 句柄给 `rtc-client` 按 16KB 分块 `slice` 读取，更省内存。
   */
  const pickAndSendFiles = (): void => {
    fileInputRef.current?.click()
  }

  const saveFile = async (messageId: string): Promise<void> => {
    const entry = clientRef.current?.getFileBlob(messageId)
    if (!entry) return
    try {
      const bytes = new Uint8Array(await entry.blob.arrayBuffer())
      const saved = await ctxRef.current.saveFile(entry.name, bytes)
      if (saved) ctxRef.current.notify?.success?.(t("文件已保存"))
    } catch (err) {
      ctxRef.current.notify?.error?.(err instanceof Error ? err.message : String(err))
    }
  }

  const peers: PeerSnapshot[] = useMemo(() => snap?.peers ?? [], [snap?.peers])

  // 被全屏的成员离开后自动退出舞台内全屏；按 Esc 也退出
  useEffect(() => {
    if (!focusedTile || focusedTile === LOCAL_TILE_ID) return
    if (!peers.some((peer) => peer.id === focusedTile)) setFocusedTile(null)
  }, [focusedTile, peers])

  useEffect(() => {
    if (!focusedTile) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setFocusedTile(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focusedTile])

  if (left || !snap) {
    return (
      <div className="fm-root">
        <div className="fm-stage" style={{ overflow: 'auto' }}>
          <div className="fm-overlay-tip">
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{left ? t("你已离开会议") : t("正在连接会议室…")}</div>
            <div className="fm-muted" style={{ fontSize: 12, marginBottom: 14 }}>{t("房间 {room}", { room: room })}</div>
            {left && (
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
                <Button onClick={() => setEpoch((n) => n + 1)}>{t("重新加入会议")}</Button>
                <Button variant="outline" onClick={onBackToLobby}>{t("返回大厅")}</Button>
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  const closed = snap.status === 'closed'

  return (
    <div className="fm-root">
      <div className="fm-toolbar">
        <div className="fm-room-info">
          <strong className="fm-truncate" title={room}>{room}</strong>
          <span className="fm-status" data-status={snap.status}>
            {t("{status} · {count} 人", { status: snap.status === 'connecting' ? t("连接中…") : closed ? t("已断开") : t("已连接"), count: peers.length + 1 })}{' '}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("复制房间号")}
            title={t("复制房间号")}
            onClick={() => {
              void navigator.clipboard?.writeText(room).then(
                () => ctxRef.current.notify?.success?.(t("房间号 {room} 已复制", { room: room })),
                () => ctxRef.current.notify?.info?.(t("房间号：{room}", { room: room }))
              )
            }}
          >
            <Icon name="copy" size={14} />
            <span className="fm-copy-label">{t("复制房间号")}</span>
          </Button>
          <Button variant={chatOpen ? 'secondary' : 'ghost'} size="sm" aria-expanded={chatOpen} onClick={() => setChatOpen(!chatOpen)}>
            <Icon name="chat" size={14} />{' '}{t("聊天{suffix}", { suffix: !chatOpen && unread > 0 ? `(${unread > 99 ? '99+' : unread})` : '' })}
          </Button>
        </div>
      </div>

      <div className="fm-body">
        <div className="fm-stage">
          {closed && (
            <div className="fm-overlay-tip">
              <div style={{ fontWeight: 600, marginBottom: 6 }}>{t("会议连接已结束")}</div>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
                <Button onClick={() => setEpoch((n) => n + 1)}>{t("重新连接")}</Button>
                <Button variant="outline" onClick={onBackToLobby}>{t("返回大厅")}</Button>
              </div>
            </div>
          )}
          {!closed && (
            <div className="fm-grid" data-fullscreen={focusedTile !== null || undefined}>
              <VideoTile
                t={t}
                stream={snap.localStream}
                name={t("{name}（我）", { name: name })}
                audio={snap.localAudio}
                video={snap.localVideo && !snap.localScreen}
                screen={snap.localScreen}
                muted
                mirror={!snap.localScreen}
                isLocal
                fullscreen={focusedTile === LOCAL_TILE_ID}
                onToggleFullscreen={() =>
                  setFocusedTile((current) => (current === LOCAL_TILE_ID ? null : LOCAL_TILE_ID))
                }
              />
              {peers.map((peer: PeerSnapshot) => (
                <VideoTile
                  t={t}
                  key={peer.id}
                  stream={peer.stream}
                  name={peer.name}
                  audio={peer.audio}
                  video={peer.video}
                  screen={peer.screen}
                  muted={false}
                  connState={peer.connState}
                  sinkId={snap.selectedSinkId || undefined}
                  fullscreen={focusedTile === peer.id}
                  onToggleFullscreen={() =>
                    setFocusedTile((current) => (current === peer.id ? null : peer.id))
                  }
                />
              ))}
            </div>
          )}
        </div>

        {chatOpen && (
          <aside className="fm-chat">
            <div className="fm-chat-head">
              <span>{t("聊天与文件")}</span>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                aria-label={t("收起聊天")}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted-foreground)', padding: 4 }}
              >
                <Icon name="close" size={15} />
              </button>
            </div>
            <div className="fm-chat-list" ref={listRef}>
              {snap.messages.length === 0 && (
                <p className="fm-hint" style={{ textAlign: 'center', marginTop: 24 }}>{' '}{t("消息和文件仅在成员间传输。点击回形针发送文件，单个文件最大 200 MB。")}{' '}</p>
              )}
              {snap.messages.map((m) => {
                if (m.kind === 'system') return <div className="fm-sys-msg" key={m.id}>{m.text}</div>
                if (m.kind === 'file') {
                  return (
                    <div className="fm-msg-row" data-mine={m.mine} key={m.id}>
                      <span className="fm-msg-meta">{m.mine ? t("我") : m.senderName} · {formatTime(m.timestamp)}</span>
                      <FileMessageCard message={m} onSave={(id) => void saveFile(id)} t={t} />
                    </div>
                  )
                }
                return (
                  <div className="fm-msg-row" data-mine={m.mine} key={m.id}>
                    <span className="fm-msg-meta">{m.mine ? t("我") : m.senderName} · {formatTime(m.timestamp)}</span>
                    <div className="fm-bubble">{m.text}</div>
                  </div>
                )
              })}
            </div>
            <div className="fm-chat-input">
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="*/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : []
                    if (files.length) void clientRef.current?.sendFiles(files)
                    e.target.value = ''
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  title={t("发送任意文件（可多选，单文件 ≤ 200MB）")}
                  disabled={closed}
                  onClick={pickAndSendFiles}
                >
                  <Icon name="clip" size={17} />
                </Button>
                <Input
                  variant="muted"
                  value={draft}
                  placeholder={t("发送消息…")}
                  aria-label={t("发送消息")}
                  disabled={closed}
                  onChange={(e: any) => setDraft(e.target.value)}
                  onKeyDown={(e: any) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                      e.preventDefault()
                      doSendChat()
                    }
                  }}
                />
                <Button size="icon" disabled={closed || !draft.trim()} onClick={doSendChat} title={t("发送")}>
                  <Icon name="send" size={16} />
                </Button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {!closed && <div className="fm-controls">
        <button type="button" className="fm-ctrl-btn" aria-pressed={snap.localAudio} onClick={() => void clientRef.current?.toggleAudio()}>
          <Icon name={snap.localAudio ? 'mic' : 'micOff'} size={19} />
          {snap.localAudio ? t("麦克风开") : t("麦克风关")}
        </button>
        <button type="button" className="fm-ctrl-btn" aria-pressed={snap.localVideo && !snap.localScreen} onClick={() => void clientRef.current?.toggleVideo()}>
          <Icon name={snap.localVideo && !snap.localScreen ? 'video' : 'videoOff'} size={19} />
          {snap.localVideo && !snap.localScreen ? t("摄像头开") : t("摄像头关")}
        </button>
        <button
          type="button"
          className="fm-ctrl-btn"
          aria-pressed={snap.localScreen}
          disabled={!snap.canScreenShare}
          aria-disabled={!snap.canScreenShare}
          title={
            snap.canScreenShare
              ? t("共享你的屏幕给其他成员")
              : t("当前浏览器不支持屏幕共享（如手机浏览器或非 HTTPS 环境），请用电脑 Chrome / Edge / Firefox 或 Fizz 桌面客户端")
          }
          style={!snap.canScreenShare ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
          onClick={() => void clientRef.current?.toggleScreen(!snap.localScreen)}
        >
          <Icon name="screen" size={19} />
          {snap.canScreenShare ? (snap.localScreen ? t("结束共享") : t("共享屏幕")) : t("不支持共享")}
        </button>
        <button type="button" className="fm-ctrl-btn" onClick={() => setDeviceOpen(true)}>
          <Icon name="sliders" size={19} />{' '}{t("设备")}{' '}</button>
        <button type="button" className="fm-ctrl-btn" data-danger="true" onClick={doLeave}>
          <Icon name="leave" size={19} />{' '}{t("离开会议")}{' '}</button>
      </div>}
      <DeviceDialog
        t={t}
        open={deviceOpen}
        snap={snap}
        clientRef={clientRef}
        onOpenChange={setDeviceOpen}
      />
    </div>
  )
}

/** 单页面内的状态机：大厅 ↔ 会议室 */
function MeetView({ ctx }: { ctx: any }) {
  const t = ctx.i18n.t
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const [session, setSession] = useState<{ room: string; name: string; password: string } | null>(null)
  const [config, setConfig] = useState<MeetingConfig | null>(null)

  useEffect(() => {
    ctxRef.current.setTitle?.(session ? t("会议 {room}", { room: session.room }) : t("视频会议"))
  }, [session])

  // 连接配置（外部信令地址 / Token / ICE 兜底）在插件挂载时取一次；旧服务端没有该 RPC 时回落内置信令
  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const res = await ctxRef.current.rpc('config')
        if (cancelled) return
        if (res?.signalingInvalid) {
          ctxRef.current.notify?.error?.(
            ctxRef.current.i18n.t('外部信令服务器地址不合法（需为 ws:// 或 wss://），已回退内置信令')
          )
        }
        const embeddedRaw = res?.embeddedServer
        const embeddedServer: EmbeddedServerStatus = {
          enabled: Boolean(embeddedRaw?.enabled),
          running: Boolean(embeddedRaw?.running),
          host: typeof embeddedRaw?.host === 'string' ? embeddedRaw.host : '',
          port: typeof embeddedRaw?.port === 'number' ? embeddedRaw.port : 0,
          error: typeof embeddedRaw?.error === 'string' && embeddedRaw.error ? embeddedRaw.error : null
        }
        if (embeddedServer.enabled && embeddedServer.error) {
          ctxRef.current.notify?.error?.(
            ctxRef.current.i18n.t('内置信令服务启动失败：{error}', { error: embeddedServer.error })
          )
        }
        setConfig({
          signalingUrl: typeof res?.signalingUrl === 'string' ? (normalizeSignalingUrl(res.signalingUrl) ?? '') : '',
          signalingToken: typeof res?.signalingToken === 'string' ? res.signalingToken : '',
          iceServers: Array.isArray(res?.iceServers) ? res.iceServers : [],
          maxRoomSize: typeof res?.maxRoomSize === 'number' ? res.maxRoomSize : DEFAULT_MAX_ROOM_SIZE,
          embeddedServer
        })
      } catch {
        if (!cancelled) setConfig(FALLBACK_CONFIG)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  if (!config) {
    return (
      <div className="fm-root">
        <div className="fm-stage" style={{ overflow: 'auto' }}>
          <div className="fm-overlay-tip">
            <div className="fm-muted" style={{ fontSize: 12 }}>{t('正在连接会议室…')}</div>
          </div>
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <LobbyView
        ctx={ctx}
        config={config}
        onEnter={(room, name, password) => setSession({ room, name, password })}
      />
    )
  }
  return (
    <RoomView
      key={`${session.room}:${session.name}`}
      room={session.room}
      name={session.name}
      password={session.password}
      ctx={ctx}
      config={config}
      onBackToLobby={() => setSession(null)}
    />
  )
}

export function render(_surfaceId: string, ctx: any): React.ReactNode {
  return <MeetView ctx={ctx} />
}
