/**
 * 浏览器端 mesh 视频会议客户端（参考 met 的 `WebRTCService.ts` 重做协议层）。
 *
 * 相比参考版修掉四个会在真实多人 / 大文件下出事的点：
 * 1. **Perfect Negotiation**：明确 `polite` 角色 + `makingOffer` + `ignoreOffer` + 显式 rollback，
 *    避免双方同时发 offer 时互相把 `have-local-offer` 当 `stable` 处理而崩掉；
 * 2. **ICE 候选排队**：`remoteDescription` 未设置前先攒进 `pendingIce`，setRemoteDescription 后再补，
 *    不丢开局 candidate；
 * 3. **DataChannel 唯一属主**：按固定 ID 序 `selfId > peerId`（即非 polite 方）建一条有序通道，
 *    另一方只走 `ondatachannel`，杜绝参考版双方各建一条导致引用互相覆盖的问题；
 * 4. **文件二进制直传 + 背压**：16KB `ArrayBuffer` 直接走 SCTP（带 2 字节头长 + JSON 头），
 *    不转 JSON 数字数组；`bufferedAmount` 超 8MB 就等 `bufferedamountlow`，不靠 `sleep(10)` 硬压。
 *
 * 媒体轨复用预建的 audio / video transceiver（`sender.replaceTrack` 换轨不触发重新协商）。
 */

import { toDeviceOptions, type DeviceOption } from './device-utils'
import {
  CHANNEL_LABEL,
  FILE_CHUNK_SIZE,
  MAX_CHAT_CHARS,
  MAX_FILE_SIZE,
  decodeBinaryFrame,
  encodeBinaryFrame,
  parseJsonObject,
  type ChatPayload,
  type IceServerConfig,
  type MediaFlags
} from './protocol'

import { createLiveness } from '@fizz/agent-client/socket-liveness'

export interface MeetingSocket {
  send(data: string | ArrayBuffer | Uint8Array): void
  onMessage(cb: (data: string | ArrayBufferLike, binary: boolean) => void): () => void
  onClose(cb: (reason?: string) => void): () => void
  close(): void
}

export interface PeerSnapshot {
  id: string
  name: string
  audio: boolean
  video: boolean
  screen: boolean
  connState: string
  stream: MediaStream
}

export type MeetingMessage =
  | {
      id: string
      kind: 'system' | 'text'
      senderId: string
      senderName: string
      text: string
      mine: boolean
      timestamp: number
    }
  | {
      id: string
      kind: 'file'
      senderId: string
      senderName: string
      fileName: string
      fileSize: number
      mimeType: string
      progress: number
      status: 'sending' | 'receiving' | 'done' | 'failed'
      mine: boolean
      timestamp: number
    }

export interface MeetingSnapshot {
  status: 'connecting' | 'connected' | 'closed'
  error: string | null
  selfId: string | null
  room: string
  canScreenShare: boolean
  canSelectSpeaker: boolean
  audioInputs: DeviceOption[]
  videoInputs: DeviceOption[]
  audioOutputs: DeviceOption[]
  selectedAudioId: string
  selectedVideoId: string
  selectedSinkId: string
  localAudio: boolean
  localVideo: boolean
  localScreen: boolean
  localStream: MediaStream | null
  peers: PeerSnapshot[]
  messages: MeetingMessage[]
}

interface IncomingFileState {
  messageId: string
  senderId: string
  senderName: string
  fileName: string
  fileSize: number
  mimeType: string
  chunks: Uint8Array[]
  receivedBytes: number
  lastReport: number
}

/** WebAudio 混音图：麦克风（已启用 AEC）与共享系统声音合成为一路发送音轨 */
interface AudioMixState {
  ctx: AudioContext
  dest: MediaStreamAudioDestinationNode
  micGain: GainNode
  screenGain: GainNode
  micSource: MediaStreamAudioSourceNode | null
  screenSource: MediaStreamAudioSourceNode | null
  track: MediaStreamTrack
}

interface PeerSession {
  id: string
  name: string
  pc: RTCPeerConnection
  polite: boolean
  makingOffer: boolean
  ignoreOffer: boolean
  pendingIce: RTCIceCandidateInit[]
  channel: RTCDataChannel | null
  stream: MediaStream
  audio: boolean
  video: boolean
  screen: boolean
  connState: string
  closed: boolean
  /** 每个 peer 的文件发送串行队列，避免同一 DataChannel 上多文件互相抢带宽 */
  fileChain: Promise<void>
}

/** `RTCDataChannel.bufferedAmount` 高水位（超过就暂停发块）与低水位 */
const BUFFER_HIGH_WATER = 8 * 1024 * 1024
const BUFFER_LOW_WATER = 512 * 1024
/** 麦克风 + 系统声音混音时每路增益，留余量避免叠加削波 */
const AUDIO_MIX_GAIN = 0.85

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

function loadDevicePref(kind: 'audio' | 'video' | 'sink'): string {
  try {
    return localStorage.getItem(`fizz.meet.device.${kind}`) ?? ''
  } catch {
    return ''
  }
}

function saveDevicePref(kind: 'audio' | 'video' | 'sink', value: string): void {
  try {
    localStorage.setItem(`fizz.meet.device.${kind}`, value)
  } catch {
    // 隐私模式 / 非浏览器单测环境忽略
  }
}

export class MeshMeetingClient {
  private readonly room: string
  private readonly displayName: string
  /** 房间密码（可选）；只随入房查询串发送，不落盘 */
  private readonly password: string
  private readonly openSocket: (query?: string) => MeetingSocket
  private readonly onChange: (snapshot: MeetingSnapshot) => void
  private readonly onNotice?: (kind: 'error' | 'success' | 'info', text: string, params?: Record<string, string>) => void

  private socket: MeetingSocket | null = null
  private offSocket: (() => void) | null = null
  private readonly heartbeat = createLiveness({
    intervalMs: 25_000,
    timeoutMs: 75_000,
    ping: () => this.sendServer({ type: 'ping' }),
    declareDead: () => this.failAndClose('信令连接已断开')
  })
  private iceServers: IceServerConfig[] = [{ urls: 'stun:stun.l.google.com:19302' }]
  private status: MeetingSnapshot['status'] = 'connecting'
  private errorText: string | null = null
  private selfId: string | null = null
  private peers = new Map<string, PeerSession>()
  private messages: MeetingMessage[] = []
  private seenMessageIds = new Set<string>()
  private closed = false
  private openingAudio = false
  private openingVideo = false // 摄像头和共享屏幕共用 video sender
  private leftCleanly = false

  private audioTrack: MediaStreamTrack | null = null
  private screenAudioTrack: MediaStreamTrack | null = null
  private audioMix: AudioMixState | null = null
  /** 本次共享已提示过「系统声音混音失败」：同一场共享只提示一次 */
  private systemAudioFallbackNotified = false
  private cameraTrack: MediaStreamTrack | null = null
  private screenTrack: MediaStreamTrack | null = null
  private localAudio = false
  private localVideo = false
  private localStream: MediaStream | null = null
  private audioInputs: DeviceOption[] = []
  private videoInputs: DeviceOption[] = []
  private audioOutputs: DeviceOption[] = []
  private selectedAudioId = loadDevicePref('audio')
  private selectedVideoId = loadDevicePref('video')
  private selectedSinkId = loadDevicePref('sink')
  private readonly onDeviceChange = (): void => {
    if (this.closed) return
    void this.refreshDevices()
  }

  private incomingFiles = new Map<string, IncomingFileState>()
  private fileBlobs = new Map<string, { name: string; mimeType: string; blob: Blob }>()

  constructor(opts: {
    room: string
    name: string
    /** 房间密码（可选）：创建加密房间或加入已有加密房间时带上 */
    password?: string
    openSocket: (query?: string) => MeetingSocket
    onChange: (snapshot: MeetingSnapshot) => void
    onNotice?: MeshMeetingClient['onNotice']
    /** 本端兜底 ICE 配置：外部信令 welcome 未下发 iceServers 时使用 */
    iceServers?: IceServerConfig[]
  }) {
    this.room = opts.room
    this.displayName = opts.name
    this.password = opts.password ?? ''
    this.openSocket = opts.openSocket
    this.onChange = opts.onChange
    this.onNotice = opts.onNotice
    if (opts.iceServers?.length) this.iceServers = opts.iceServers
  }

  start(): void {
    if (this.closed) return
    this.status = 'connecting'
    this.errorText = null
    this.emit()
    const parts = [
      `room=${encodeURIComponent(this.room)}`,
      `name=${encodeURIComponent(this.displayName)}`
    ]
    if (this.password) parts.push(`password=${encodeURIComponent(this.password)}`)
    const query = parts.join('&')
    let socket: MeetingSocket
    try {
      socket = this.openSocket(query)
    } catch (err) {
      this.failAndClose(err instanceof Error ? err.message : String(err))
      return
    }
    this.socket = socket
    socket.onMessage((data, binary) => {
      this.heartbeat.noteFrame()
      if (binary) return
      this.handleServerMessage(typeof data === 'string' ? data : String(data))
    })
    socket.onClose((reason) => {
      if (this.closed || this.leftCleanly) return
      this.failAndClose(reason ? `信令连接已断开：${reason}` : '信令连接已断开')
    })
    this.heartbeat.start()
    navigator.mediaDevices?.addEventListener?.('devicechange', this.onDeviceChange)
    void this.refreshDevices()
  }

  /** 离开会议并彻底释放连接 / 媒体轨（组件卸载也调它） */
  leave(): void {
    if (this.closed) return
    this.closed = true
    this.leftCleanly = true
    this.heartbeat.stop()
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.onDeviceChange)
    this.offSocket?.()
    this.offSocket = null
    try {
      this.socket?.close()
    } catch {
      // 已经关闭
    }
    this.socket = null
    this.disposePeers()
    this.stopAllLocalMedia()
    this.incomingFiles.clear()
    this.fileBlobs.clear()
    this.status = 'closed'
    this.emit()
  }

  getSnapshot(): MeetingSnapshot {
    return this.buildSnapshot()
  }

  getFileBlob(messageId: string): { name: string; mimeType: string; blob: Blob } | undefined {
    return this.fileBlobs.get(messageId)
  }

  async refreshDevices(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return
    try {
      const list = await navigator.mediaDevices.enumerateDevices()
      if (this.closed) return
      this.audioInputs = toDeviceOptions(list, 'audioinput')
      this.videoInputs = toDeviceOptions(list, 'videoinput')
      this.audioOutputs = toDeviceOptions(list, 'audiooutput')
      this.emit()
    } catch {
      // 非安全上下文等场景下 enumerateDevices 可能拒绝，忽略保持空列表
    }
  }

  /** 主动探测一次设备（弹权限框读取设备名），拿到后立即关闭临时流，不动当前通话轨 */
  async probeDevices(): Promise<void> {
    try {
      this.assertMediaSupported()
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true })
        s.getTracks().forEach((t) => t.stop())
      } catch {
        // 无麦克风或被拒：继续尝试视频，不因此中断列表刷新
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: true })
        s.getTracks().forEach((t) => t.stop())
      } catch {
        // 无摄像头或被拒：继续
      }
      await this.refreshDevices()
    } catch (err) {
      this.onNotice?.('error', this.mediaErrorText(err, '设备'))
    }
  }

  async selectAudioInput(deviceId: string): Promise<void> {
    this.selectedAudioId = deviceId
    saveDevicePref('audio', deviceId)
    this.emit()
    if (!this.audioTrack || this.audioTrack.readyState === 'ended') return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      const next = stream.getAudioTracks()[0]
      if (!next || this.closed) {
        next?.stop()
        return
      }
      next.enabled = this.localAudio
      const old = this.audioTrack
      this.audioTrack = next
      next.onended = () => this.handleTrackEnded(next, 'audio')
      this.syncAudioMixSources()
      this.applyAudioSenderToAllPeers()
      this.warnIfSystemAudioDropped()
      old.stop()
      await this.refreshDevices()
      this.emit()
    } catch (err) {
      this.onNotice?.('error', this.mediaErrorText(err, '麦克风切换'))
      await this.refreshDevices()
    }
  }

  async selectVideoInput(deviceId: string): Promise<void> {
    this.selectedVideoId = deviceId
    saveDevicePref('video', deviceId)
    this.emit()
    if (!this.cameraTrack || this.cameraTrack.readyState === 'ended') return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      })
      const next = stream.getVideoTracks()[0]
      if (!next || this.closed) {
        next?.stop()
        return
      }
      next.enabled = this.localVideo
      const old = this.cameraTrack
      this.cameraTrack = next
      next.onended = () => this.handleTrackEnded(next, 'video')
      // 正在共享屏幕时不抢画面：只换底层摄像头句柄，屏幕结束恢复时会用到新摄像头
      if (!this.screenTrack) {
        for (const peer of this.peers.values()) {
          this.replaceSenderTrack(peer, 'video', this.localVideo ? next : null)
        }
      }
      old.stop()
      this.syncLocalPreview()
      await this.refreshDevices()
      this.emit()
    } catch (err) {
      this.onNotice?.('error', this.mediaErrorText(err, '摄像头切换'))
      await this.refreshDevices()
    }
  }

  selectAudioOutput(deviceId: string): void {
    this.selectedSinkId = deviceId
    saveDevicePref('sink', deviceId)
    this.emit()
  }

  /** 当前应发给对端的音轨：有共享系统声音时是 WebAudio 混音轨（麦克风 AEC 处理后 + 系统声音） */
  private audioOutTrack(): MediaStreamTrack | null {
    if (this.screenAudioTrack) {
      // 只有系统声音源确实接进混音图才用混音轨，否则系统声音会被静默丢掉
      if (this.audioMix?.track && this.audioMix.screenSource) return this.audioMix.track
      // 没有麦克风时直接把系统声音轨发出去
      if (!this.audioTrack) return this.screenAudioTrack
    }
    return this.audioTrack
  }

  private applyAudioSenderToAllPeers(): void {
    const track = this.audioOutTrack()
    for (const peer of this.peers.values()) this.replaceSenderTrack(peer, 'audio', track)
  }

  /** 同时有麦克风和系统声音、但混音不可用时只能发一路：提示用户系统声音未能共享 */
  private warnIfSystemAudioDropped(): void {
    if (this.systemAudioFallbackNotified) return
    if (!this.screenAudioTrack || !this.audioTrack) return
    if (this.audioMix?.track && this.audioMix.screenSource) return
    this.systemAudioFallbackNotified = true
    this.onNotice?.('info', '系统声音混音失败，本次共享仅发送麦克风声音，系统声音未能共享')
  }

  /** 初始化混音图（只有拿到共享系统声音轨后才建） */
  private buildAudioMix(): void {
    if (this.audioMix || typeof AudioContext === 'undefined' || typeof MediaStream === 'undefined') {
      return
    }
    let ctx: AudioContext | null = null
    try {
      ctx = new AudioContext()
      const dest = ctx.createMediaStreamDestination()
      const track = dest.stream.getAudioTracks()[0]
      if (!track) {
        void ctx.close().catch(() => undefined)
        return
      }
      const micGain = ctx.createGain()
      const screenGain = ctx.createGain()
      micGain.gain.value = 0
      screenGain.gain.value = AUDIO_MIX_GAIN
      micGain.connect(dest)
      screenGain.connect(dest)
      this.audioMix = { ctx, dest, micGain, screenGain, micSource: null, screenSource: null, track }
    } catch (err) {
      console.warn('[meet] 初始化系统声音混音失败：', err)
      if (ctx) void ctx.close().catch(() => undefined)
    }
  }

  /**
   * 把麦克风与系统声音接到混音图：麦克风轨本身在 getUserMedia 里已启用
   * `echoCancellation / noiseSuppression / autoGainControl`，这里只做无损叠加，
   * 不绕过浏览器 AEC；麦克风静音（`localAudio=false`）时增益归零，系统声音保持可听。
   */
  private syncAudioMixSources(): void {
    const mix = this.audioMix
    if (!mix) return
    try {
      mix.micSource?.disconnect()
    } catch {
      // 已断开
    }
    mix.micSource = null
    try {
      mix.screenSource?.disconnect()
    } catch {
      // 已断开
    }
    mix.screenSource = null
    try {
      if (this.audioTrack) {
        const source = mix.ctx.createMediaStreamSource(new MediaStream([this.audioTrack]))
        source.connect(mix.micGain)
        mix.micSource = source
      }
    } catch (err) {
      console.warn('[meet] 接入麦克风混音失败：', err)
    }
    try {
      if (this.screenAudioTrack) {
        const source = mix.ctx.createMediaStreamSource(new MediaStream([this.screenAudioTrack]))
        source.connect(mix.screenGain)
        mix.screenSource = source
      }
    } catch (err) {
      console.warn('[meet] 接入系统声音混音失败：', err)
    }
    mix.micGain.gain.value = this.localAudio && this.audioTrack ? AUDIO_MIX_GAIN : 0
    mix.screenGain.gain.value = this.screenAudioTrack ? AUDIO_MIX_GAIN : 0
    void mix.ctx.resume().catch(() => undefined)
  }

  private disposeAudioMix(): void {
    const mix = this.audioMix
    if (!mix) return
    this.audioMix = null
    // 逐步清理：某一步 disconnect 抛错不能拦住后面的音轨释放
    try {
      mix.micSource?.disconnect()
    } catch {
      // 已清理
    }
    try {
      mix.screenSource?.disconnect()
    } catch {
      // 已清理
    }
    try {
      mix.micGain.disconnect()
    } catch {
      // 已清理
    }
    try {
      mix.screenGain.disconnect()
    } catch {
      // 已清理
    }
    try {
      mix.track.stop()
    } catch {
      // 已清理
    }
    void mix.ctx.close().catch(() => undefined)
  }

  /** 结束系统声音轨道并释放混音图，把发送音轨切回麦克风 */
  private stopScreenAudio(): void {
    this.systemAudioFallbackNotified = false
    const track = this.screenAudioTrack
    if (!track) return
    this.screenAudioTrack = null
    track.onended = null
    try {
      track.stop()
    } catch {
      // 已结束
    }
    this.disposeAudioMix()
    this.applyAudioSenderToAllPeers()
  }

  /** 仅 Windows Electron 桌面壳支持系统音频 loopback（Electron 其它平台不提供） */
  private supportsDesktopSystemAudio(): boolean {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
    const hasDesktopBridge = Boolean(
      (window as unknown as { fizzDisplayPicker?: unknown }).fizzDisplayPicker
    )
    return hasDesktopBridge && /Windows/i.test(navigator.userAgent || '')
  }

  private handleTrackEnded(track: MediaStreamTrack, kind: 'audio' | 'video'): void {
    // 设备被拔走才触发；只清理「当前正挂在会话上的那一条」，换设备停旧轨不会误清新轨
    if (this.closed) return
    if (kind === 'audio') {
      if (this.audioTrack !== track) return
      this.audioTrack = null
      this.localAudio = false
      this.syncAudioMixSources()
      this.applyAudioSenderToAllPeers()
    } else {
      if (this.cameraTrack !== track) return
      this.cameraTrack = null
      this.localVideo = false
      if (!this.screenTrack) {
        for (const peer of this.peers.values()) this.replaceSenderTrack(peer, 'video', null)
      }
      this.syncLocalPreview()
    }
    this.broadcastMediaState()
    this.emit()
    void this.refreshDevices()
  }

  async toggleAudio(): Promise<void> {
    if (this.closed || this.openingAudio) return
    this.openingAudio = true
    try {
      this.assertMediaSupported()
      if (!this.audioTrack || this.audioTrack.readyState === 'ended') {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: this.selectedAudioId ? { exact: this.selectedAudioId } : undefined,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        })
        if (this.closed) return stream.getTracks().forEach(track => track.stop())
        const track = stream.getAudioTracks()[0] ?? null
        this.audioTrack = track
        if (track) {
          track.onended = () => this.handleTrackEnded(track, 'audio')
        }
        this.localAudio = this.audioTrack !== null
        void this.refreshDevices()
      } else {
        this.localAudio = !this.localAudio
        this.audioTrack.enabled = this.localAudio
      }
      if (this.audioTrack) this.audioTrack.enabled = this.localAudio
      this.syncAudioMixSources()
      this.applyAudioSenderToAllPeers()
      this.warnIfSystemAudioDropped()
      this.syncLocalPreview()
      this.broadcastMediaState()
      this.emit()
    } catch (err) {
      this.onNotice?.('error', this.mediaErrorText(err, '麦克风'))
    } finally {
      this.openingAudio = false
    }
  }

  async toggleVideo(): Promise<void> {
    if (this.closed || this.openingVideo) return
    this.openingVideo = true
    try {
      this.assertMediaSupported()
      if (this.screenTrack) this.stopScreenShare()
      if (this.closed) return
      if (!this.cameraTrack || this.cameraTrack.readyState === 'ended') {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: this.selectedVideoId ? { exact: this.selectedVideoId } : undefined,
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode: this.selectedVideoId ? undefined : 'user'
          },
          audio: false
        })
        if (this.closed) return stream.getTracks().forEach(track => track.stop())
        const track = stream.getVideoTracks()[0] ?? null
        this.cameraTrack = track
        if (track) {
          track.onended = () => this.handleTrackEnded(track, 'video')
        }
        this.localVideo = this.cameraTrack !== null
        void this.refreshDevices()
      } else {
        this.localVideo = !this.localVideo
      }
      if (this.cameraTrack) {
        this.cameraTrack.enabled = this.localVideo
        for (const peer of this.peers.values()) {
          this.replaceSenderTrack(peer, 'video', this.localVideo ? this.cameraTrack : null)
        }
      }
      this.syncLocalPreview()
      this.broadcastMediaState()
      this.emit()
    } catch (err) {
      this.onNotice?.('error', this.mediaErrorText(err, '摄像头'))
    } finally {
      this.openingVideo = false
    }
  }

  async toggleScreen(enable = !this.screenTrack): Promise<void> {
    // 按界面的操作意图执行，浏览器刚停止共享时，旧按钮也不能重新打开选择器。
    if (this.closed || this.openingVideo || enable === Boolean(this.screenTrack)) return
    this.openingVideo = true
    try {
      if (!this.supportsScreenShare()) {
        this.onNotice?.(
          'info',
          '当前浏览器不支持网页屏幕共享（getDisplayMedia 不可用）。请改用电脑上的 Chrome / Edge / Firefox 或 Fizz 桌面客户端；手机浏览器一般不提供该能力。'
        )
        return
      }
      this.assertMediaSupported()
      if (this.screenTrack) {
        this.stopScreenShare()
      } else {
        const includeSystemAudio = this.supportsDesktopSystemAudio()
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: includeSystemAudio
        })
        if (this.closed) {
          stream.getTracks().forEach((item) => item.stop())
          return
        }
        const track = stream.getVideoTracks()[0]
        if (!track || track.readyState === 'ended') {
          stream.getTracks().forEach((item) => item.stop())
          return
        }
        const screenAudio = stream.getAudioTracks?.()[0] ?? null
        this.screenTrack = track
        track.onended = () => {
          if (!this.closed && this.screenTrack === track) this.stopScreenShare()
        }
        if (screenAudio) {
          this.screenAudioTrack = screenAudio
          this.systemAudioFallbackNotified = false
          screenAudio.onended = () => {
            if (!this.closed && this.screenAudioTrack === screenAudio) this.stopScreenAudio()
          }
          this.buildAudioMix()
          this.syncAudioMixSources()
        }
        for (const peer of this.peers.values()) this.replaceSenderTrack(peer, 'video', this.screenTrack)
        this.applyAudioSenderToAllPeers()
        this.warnIfSystemAudioDropped()
        this.syncLocalPreview()
        this.broadcastMediaState()
        this.emit()
      }
    } catch (err) {
      // 用户主动取消屏幕选择器不报错弹 toast；桌面壳 callback(null) 拒绝时
      // Chromium/Electron 可能落成 "Invalid capture constraints"（不是 NotAllowedError）
      if (this.isScreenShareCancelled(err)) return
      this.onNotice?.('error', this.mediaErrorText(err, '屏幕共享'))
    } finally {
      this.openingVideo = false
    }
  }

  /** 屏幕选择被用户取消 / 拒绝：各端形态不统一，统一在这里吞掉，不弹错误 toast */
  private isScreenShareCancelled(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false
    const shape = err as { name?: unknown; message?: unknown }
    if (shape.name === 'NotAllowedError' || shape.name === 'AbortError') return true
    const message = typeof shape.message === 'string' ? shape.message.toLowerCase() : ''
    return (
      message.includes('invalid capture constraints') ||
      message.includes('permission denied') ||
      message.includes('not allowed')
    )
  }

  private stopScreenShare(): void {
    const track = this.screenTrack
    if (!track) return
    this.screenTrack = null
    track.onended = null
    try {
      track.stop()
    } catch {
      // 已结束
    }
    this.stopScreenAudio()
    const restore = this.localVideo && this.cameraTrack?.enabled ? this.cameraTrack : null
    for (const peer of this.peers.values()) this.replaceSenderTrack(peer, 'video', restore)
    this.syncLocalPreview()
    this.broadcastMediaState()
    this.emit()
  }

  sendChat(text: string): boolean {
    const content = text.trim().slice(0, MAX_CHAT_CHARS)
    if (!content || this.status !== 'connected') return false
    const message: ChatPayload = { id: uuid(), content, timestamp: Date.now() }
    const selfId = this.selfId ?? 'self'
    this.pushMessage({
      id: message.id,
      kind: 'text',
      senderId: selfId,
      senderName: this.displayName,
      text: content,
      mine: true,
      timestamp: message.timestamp
    })
    const payload = JSON.stringify({ type: 'chat', message })
    for (const peer of this.peers.values()) {
      if (this.channelOpen(peer)) {
        try {
          peer.channel!.send(payload)
          continue
        } catch {
          // DataChannel 刚断：走下面的 WS 兜底
        }
      }
      // DataChannel 尚未建立 / 发送失败：服务端直投兜底，保证房间内所有人都能收到
      this.sendServer({ type: 'chat-to', to: peer.id, message })
    }
    return true
  }

  async sendFiles(files: File[]): Promise<void> {
    if (this.status !== 'connected' || this.closed) return
    const targets = [...this.peers.values()].filter((p) => this.channelOpen(p))
    if (targets.length === 0) {
      this.onNotice?.('info', '房间里暂时没有可接收文件的成员（等对方接入后再发）')
      return
    }
    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        this.onNotice?.('error', `「${file.name}」超过单文件 200MB 上限，未发送`)
        continue
      }
      const transferId = uuid()
      const fileId = `${this.selfId}:${transferId}`
      const mimeType = file.type || 'application/octet-stream'
      const messageId = `file_${fileId}`
      this.pushMessage({
        id: messageId,
        kind: 'file',
        senderId: this.selfId ?? 'self',
        senderName: this.displayName,
        fileName: file.name,
        fileSize: file.size,
        mimeType,
        progress: 0,
        status: 'sending',
        mine: true,
        timestamp: Date.now()
      })
      // 本端直接保留 Blob 引用（File 本身磁盘映射，不额外占内存），方便自己回存
      this.fileBlobs.set(messageId, { name: file.name, mimeType, blob: file })

      const totalBytes = Math.max(1, file.size) * targets.length
      const sentByPeer = new Map<string, number>()
      const report = (): void => {
        let sentSum = 0
        for (const v of sentByPeer.values()) sentSum += v
        const progress = file.size === 0 ? 1 : Math.min(1, sentSum / totalBytes)
        this.patchFileMessage(messageId, { progress })
      }

      const results = await Promise.allSettled(
        targets.map((peer) => {
          const transfer = peer.fileChain.then(() =>
            this.pushFileToOnePeer(peer, file, transferId, fileId, (bytes) => {
              sentByPeer.set(peer.id, bytes)
              report()
            })
          )
          peer.fileChain = transfer.catch(() => undefined)
          return transfer
        })
      )
      const failures = results.filter(result => result.status === 'rejected').length
      if (failures) {
        this.patchFileMessage(messageId, { status: 'failed' })
        this.onNotice?.('error', `「${file.name}」发送失败：${failures}/${targets.length} 个接收端未完成`)
      } else {
        this.patchFileMessage(messageId, { progress: 1, status: 'done' })
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 信令与 mesh 连接
  // ---------------------------------------------------------------------------

  private handleServerMessage(text: string): void {
    const msg = parseJsonObject(text)
    if (!msg || this.closed) return
    switch (msg.type) {
      case 'welcome': {
        const selfId = typeof msg.selfId === 'string' ? msg.selfId : ''
        if (!selfId) return
        this.selfId = selfId
        if (Array.isArray(msg.iceServers) && msg.iceServers.length) {
          this.iceServers = msg.iceServers as IceServerConfig[]
        }
        this.status = 'connected'
        this.errorText = null
        const peers = Array.isArray(msg.peers) ? msg.peers : []
        for (const raw of peers) {
          const p = raw as { id?: unknown; name?: unknown }
          if (typeof p.id === 'string' && p.id !== selfId) this.ensurePeer(p.id, String(p.name ?? '成员'))
        }
        this.emit()
        break
      }
      case 'peer-joined': {
        const p = msg.peer as { id?: unknown; name?: unknown } | undefined
        if (!p || typeof p.id !== 'string' || p.id === this.selfId) return
        const name = String(p.name ?? '成员')
        this.ensurePeer(p.id, name)
        this.pushSystem(`${name} 加入了会议`)
        this.emit()
        break
      }
      case 'peer-left': {
        const peerId = typeof msg.peerId === 'string' ? msg.peerId : ''
        const existed = this.peers.get(peerId)
        this.removePeer(peerId)
        if (existed) {
          this.pushSystem(`${existed.name} 离开了会议`)
          this.emit()
        }
        break
      }
      case 'signal': {
        if (typeof msg.from !== 'string' || msg.from === this.selfId) return
        const data = msg.data as Record<string, unknown> | undefined
        if (!data || typeof data.kind !== 'string') return
        void this.handleSignal(
          msg.from,
          typeof msg.fromName === 'string' ? msg.fromName : '成员',
          data
        )
        break
      }
      case 'chat-relay': {
        if (typeof msg.from !== 'string') return
        const peerName = this.peers.get(msg.from)?.name ?? String(msg.name ?? '成员')
        this.receiveChat(msg.from, peerName, msg.message)
        break
      }
      case 'error': {
        this.failAndClose(typeof msg.message === 'string' ? msg.message : '进入房间失败')
        break
      }
      default:
        break
    }
  }

  private sendServer(payload: Record<string, unknown>): void {
    if (this.closed || this.status === 'closed') return
    try {
      this.socket?.send(JSON.stringify(payload))
    } catch {
      // 连接正在关闭
    }
  }

  private sendSignal(to: string, data: Record<string, unknown>): void {
    this.sendServer({ type: 'signal', to, data })
  }

  private createPeerConnection(peerId: string, name: string): PeerSession {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers as RTCIceServer[] })
    // 先建双向 transceiver：之后开关麦/摄像头/换屏幕轨用 replaceTrack，免整连接重协商
    pc.addTransceiver('audio', { direction: 'sendrecv' })
    pc.addTransceiver('video', { direction: 'sendrecv' })

    const session: PeerSession = {
      id: peerId,
      name,
      pc,
      polite: (this.selfId ?? '') < peerId,
      makingOffer: false,
      ignoreOffer: false,
      pendingIce: [],
      channel: null,
      stream: new MediaStream(),
      audio: false,
      video: false,
      screen: false,
      connState: 'new',
      closed: false,
      fileChain: Promise.resolve()
    }

    // 加入前本地已开的麦 / 摄像头补挂到对应 sender
    const initialAudio = this.audioOutTrack()
    if (initialAudio) void pc.getTransceivers()[0]!.sender.replaceTrack(initialAudio).catch(() => undefined)
    const initialVideo = this.screenTrack ?? (this.localVideo ? this.cameraTrack : null)
    if (initialVideo) void pc.getTransceivers()[1]!.sender.replaceTrack(initialVideo).catch(() => undefined)

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal(peerId, { kind: 'ice', candidate: event.candidate.toJSON() })
      }
    }
    pc.onnegotiationneeded = async () => {
      if (session.closed || this.closed) return
      try {
        session.makingOffer = true
        await pc.setLocalDescription(await pc.createOffer())
        this.sendSignal(peerId, { kind: 'offer', sdp: pc.localDescription?.sdp ?? '' })
      } catch (err) {
        console.warn('[meet] createOffer failed:', err)
      } finally {
        session.makingOffer = false
      }
    }
    pc.ontrack = (event) => {
      // 每个 peer 维护一条稳定 MediaStream（按 kind 替换旧轨），换轨不重绑 srcObject
      for (const t of session.stream.getTracks()) {
        if (t.kind === event.track.kind) session.stream.removeTrack(t)
      }
      session.stream.addTrack(event.track)
      this.emit()
    }
    // ICE 和 PeerConnection 可能先后上报同一次失败。
    const updateConnection = (state: string): void => {
      if (session.closed || session.connState === state) return
      session.connState = state
      if (state === 'failed') this.onNotice?.('error', '与「{name}」的连接失败', { name: session.name })
      this.emit()
    }
    pc.onconnectionstatechange = () => updateConnection(pc.connectionState)
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        updateConnection('connected')
        this.broadcastMediaStateTo(session)
      } else if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
        updateConnection(pc.iceConnectionState)
      }
    }
    pc.ondatachannel = (event) => {
      if (event.channel.label !== CHANNEL_LABEL) return
      if (!session.channel || session.channel.readyState !== 'open') {
        this.setupDataChannel(session, event.channel)
      }
    }

    // DataChannel 固定由非 polite（selfId 字典序更大）一方创建，保证一对 peer 恰好一条通道
    if (!session.polite) {
      const dc = pc.createDataChannel(CHANNEL_LABEL, { ordered: true })
      this.setupDataChannel(session, dc)
    }

    this.peers.set(peerId, session)
    return session
  }

  private ensurePeer(peerId: string, name: string): PeerSession {
    const existing = this.peers.get(peerId)
    if (existing) {
      if (name && existing.name !== name) existing.name = name
      return existing
    }
    return this.createPeerConnection(peerId, name || '成员')
  }

  private async handleSignal(
    fromId: string,
    fromName: string,
    data: Record<string, unknown>
  ): Promise<void> {
    const peer = this.ensurePeer(fromId, fromName)
    const pc = peer.pc
    try {
      if (data.kind === 'offer') {
        const sdp = typeof data.sdp === 'string' ? data.sdp : ''
        if (!sdp) return
        const readyForOffer = !peer.makingOffer && pc.signalingState === 'stable'
        const collision = !readyForOffer
        peer.ignoreOffer = !peer.polite && collision
        if (peer.ignoreOffer) return
        if (pc.signalingState !== 'stable') {
          // polite 端撞 offer：显式回滚本地 offer，再接收对方 offer
          await pc.setLocalDescription({ type: 'rollback' })
        }
        await pc.setRemoteDescription({ type: 'offer', sdp })
        await this.flushIce(peer)
        await pc.setLocalDescription(await pc.createAnswer())
        this.sendSignal(fromId, { kind: 'answer', sdp: pc.localDescription?.sdp ?? '' })
      } else if (data.kind === 'answer') {
        if (pc.signalingState !== 'have-local-offer') return
        await pc.setRemoteDescription({
          type: 'answer',
          sdp: typeof data.sdp === 'string' ? data.sdp : ''
        })
        await this.flushIce(peer)
      } else if (data.kind === 'ice') {
        const candidate = data.candidate as RTCIceCandidateInit | null | undefined
        if (!candidate) return
        if (pc.remoteDescription?.type) {
          await pc.addIceCandidate(candidate).catch(() => undefined)
        } else {
          peer.pendingIce.push(candidate)
        }
      }
    } catch (err) {
      if (!peer.ignoreOffer) console.warn('[meet] signal handling failed:', data.kind, err)
    }
  }

  private async flushIce(peer: PeerSession): Promise<void> {
    const pending = peer.pendingIce.splice(0)
    for (const candidate of pending) {
      await peer.pc.addIceCandidate(candidate).catch(() => undefined)
    }
  }

  private replaceSenderTrack(peer: PeerSession, kind: 'audio' | 'video', track: MediaStreamTrack | null): void {
    const transceiver = peer.pc.getTransceivers().find((t) => t.receiver.track?.kind === kind)
    if (transceiver) {
      transceiver.sender.replaceTrack(track).catch((err) => console.warn('[meet] replaceTrack failed', err))
    }
  }

  private removePeer(peerId: string): void {
    const peer = this.peers.get(peerId)
    if (!peer) return
    peer.closed = true
    try {
      peer.channel?.close()
    } catch {
      // 忽略
    }
    try {
      peer.pc.close()
    } catch {
      // 忽略
    }
    this.peers.delete(peerId)
    this.emit()
  }

  private disposePeers(): void {
    for (const id of [...this.peers.keys()]) {
      const peer = this.peers.get(id)
      if (!peer) continue
      peer.closed = true
      try {
        peer.channel?.close()
        peer.pc.close()
      } catch {
        // 忽略
      }
    }
    this.peers.clear()
  }

  private failAndClose(reason: string): void {
    if (this.closed) return
    this.errorText = reason
    this.onNotice?.('error', reason)
    this.leave()
    this.errorText = reason
    this.status = 'closed'
    this.emit()
  }

  // ---------------------------------------------------------------------------
  // DataChannel：聊天 / 媒体状态 / 文件块
  // ---------------------------------------------------------------------------

  private channelOpen(peer: PeerSession): boolean {
    return Boolean(peer.channel && peer.channel.readyState === 'open')
  }

  private setupDataChannel(peer: PeerSession, dc: RTCDataChannel): void {
    dc.binaryType = 'arraybuffer'
    dc.bufferedAmountLowThreshold = BUFFER_LOW_WATER
    peer.channel = dc

    dc.onopen = () => {
      if (peer.closed) {
        dc.close()
        return
      }
      peer.channel = dc
      this.broadcastMediaStateTo(peer)
      this.emit()
    }
    dc.onmessage = (event) => {
      this.handleChannelData(peer, event.data as unknown)
    }
    const clearIfCurrent = (): void => {
      if (peer.channel === dc) peer.channel = null
      this.emit()
    }
    dc.onclose = clearIfCurrent
    dc.onerror = clearIfCurrent
  }

  private handleChannelData(peer: PeerSession, data: unknown): void {
    if (typeof data === 'string') {
      const msg = parseJsonObject(data)
      if (!msg || typeof msg.type !== 'string') return
      if (msg.type === 'chat') {
        this.receiveChat(peer.id, peer.name, msg.message)
      } else if (msg.type === 'media') {
        const m = msg.media as Partial<MediaFlags> | undefined
        if (m) {
          peer.audio = Boolean(m.audio)
          peer.video = Boolean(m.video)
          peer.screen = Boolean(m.screen)
          this.emit()
        }
      } else if (msg.type === 'file-start') {
        this.startIncomingFile(peer, msg.file)
      } else if (msg.type === 'file-end') {
        this.finishIncomingFile(peer, msg.fileId)
      }
      return
    }

    // 二进制分块帧
    const bytes =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : null
    if (!bytes) return
    const frame = decodeBinaryFrame(bytes)
    if (!frame || frame.meta.t !== 'file-chunk') return
    const fileId = typeof frame.meta.id === 'string' ? frame.meta.id : ''
    const key = `${peer.id}:${fileId}`
    const state = this.incomingFiles.get(key)
    if (!state || state.fileSize > MAX_FILE_SIZE) return
    const payload = frame.payload
    if (state.receivedBytes + payload.byteLength > state.fileSize + FILE_CHUNK_SIZE) {
      // 数据量比声明大得多，判异常中断，防恶意撑爆内存
      this.incomingFiles.delete(key)
      this.patchFileMessage(state.messageId, { status: 'failed' })
      this.onNotice?.('error', '文件「{name}」接收不完整，已丢弃', { name: state.fileName })
      return
    }
    state.chunks.push(payload)
    state.receivedBytes += payload.byteLength
    const now = Date.now()
    if (now - state.lastReport >= 120) {
      state.lastReport = now
      this.patchFileMessage(state.messageId, {
        progress: state.fileSize ? Math.min(1, state.receivedBytes / state.fileSize) : 1
      })
    }
  }

  private receiveChat(senderId: string, senderName: string, raw: unknown): void {
    const msg = raw as Partial<ChatPayload> | undefined
    if (!msg || typeof msg.content !== 'string') return
    const content = msg.content.trim().slice(0, MAX_CHAT_CHARS)
    if (!content) return
    const id = typeof msg.id === 'string' && msg.id ? msg.id : uuid()
    if (this.seenMessageIds.has(id)) return
    const timestamp = typeof msg.timestamp === 'number' ? msg.timestamp : Date.now()
    this.pushMessage({
      id,
      kind: 'text',
      senderId,
      senderName: this.peers.get(senderId)?.name ?? senderName,
      text: content,
      mine: senderId === this.selfId,
      timestamp
    })
  }

  private broadcastMediaState(): void {
    const flags: MediaFlags = {
      audio: this.localAudio,
      video: this.localVideo && !this.screenTrack,
      screen: Boolean(this.screenTrack)
    }
    const payload = JSON.stringify({ type: 'media', media: flags })
    for (const peer of this.peers.values()) {
      if (this.channelOpen(peer)) {
        try {
          peer.channel!.send(payload)
        } catch {
          // 忽略单 peer 发送异常
        }
      }
    }
  }

  private broadcastMediaStateTo(peer: PeerSession): void {
    if (!this.channelOpen(peer)) return
    const flags: MediaFlags = {
      audio: this.localAudio,
      video: this.localVideo && !this.screenTrack,
      screen: Boolean(this.screenTrack)
    }
    try {
      peer.channel!.send(JSON.stringify({ type: 'media', media: flags }))
    } catch {
      // 忽略
    }
  }

  private async pushFileToOnePeer(
    peer: PeerSession,
    file: File,
    transferId: string,
    fileId: string,
    onSent: (bytes: number) => void
  ): Promise<void> {
    if (!this.channelOpen(peer) || peer.closed) throw new Error('channel closed')
    const dc = peer.channel!
    const totalChunks = Math.max(1, Math.ceil(file.size / FILE_CHUNK_SIZE))
    dc.send(JSON.stringify({
      type: 'file-start',
      file: {
        id: fileId, transferId, name: file.name, size: file.size,
        mimeType: file.type || 'application/octet-stream', totalChunks
      }
    }))
    for (let i = 0; i < totalChunks; i++) {
      await this.waitBufferDrain(dc, peer)
      const start = i * FILE_CHUNK_SIZE
      const end = Math.min(file.size, start + FILE_CHUNK_SIZE)
      const buf = new Uint8Array(await file.slice(start, end).arrayBuffer())
      if (dc.readyState !== 'open' || peer.closed || peer.channel !== dc) throw new Error('channel closed')
      const frame = encodeBinaryFrame({ t: 'file-chunk', id: fileId, i }, buf)
      dc.send(frame.buffer as ArrayBuffer)
      onSent(end)
    }
    dc.send(JSON.stringify({ type: 'file-end', fileId }))
  }

  private waitBufferDrain(dc: RTCDataChannel, peer: PeerSession): Promise<void> {
    if (dc.bufferedAmount <= BUFFER_HIGH_WATER || dc.readyState !== 'open' || peer.closed) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        dc.removeEventListener('bufferedamountlow', check)
        resolve()
      }
      const check = (): void => {
        if (dc.readyState !== 'open' || dc.bufferedAmount <= BUFFER_LOW_WATER || peer.closed) {
          finish()
        } else {
          timer = setTimeout(check, 300)
        }
      }
      let timer = setTimeout(check, 300)
      dc.addEventListener('bufferedamountlow', check)
    })
  }

  private startIncomingFile(peer: PeerSession, raw: unknown): void {
    const info = raw as Record<string, unknown> | undefined
    if (!info) return
    const fileId = typeof info.id === 'string' ? info.id : ''
    const fileName = (typeof info.name === 'string' ? info.name : '未命名文件').slice(0, 255)
    const fileSize: number = typeof info.size === 'number' && info.size >= 0 ? info.size : -1
    const mimeType = typeof info.mimeType === 'string' ? info.mimeType : 'application/octet-stream'
    if (!fileId || fileSize < 0 || fileSize > MAX_FILE_SIZE) {
      // 超限直接给取消帧之外不发东西，本地提示拒收
      this.onNotice?.('error', `对方发来的「${fileName}」超出 200MB 大小限制或元数据非法，已忽略`)
      return
    }
    const key = `${peer.id}:${fileId}`
    const messageId = `file_${key}`
    this.incomingFiles.set(key, {
      messageId,
      senderId: peer.id,
      senderName: peer.name,
      fileName,
      fileSize,
      mimeType,
      chunks: [],
      receivedBytes: 0,
      lastReport: 0
    })
    this.pushMessage({
      id: messageId,
      kind: 'file',
      senderId: peer.id,
      senderName: peer.name,
      fileName,
      fileSize,
      mimeType,
      progress: fileSize === 0 ? 1 : 0,
      status: fileSize === 0 ? 'done' : 'receiving',
      mine: false,
      timestamp: Date.now()
    })
  }

  private finishIncomingFile(peer: PeerSession, rawId: unknown): void {
    const fileId = typeof rawId === 'string' ? rawId : ''
    const key = `${peer.id}:${fileId}`
    const state = this.incomingFiles.get(key)
    if (!state) return
    this.incomingFiles.delete(key)
    if (state.receivedBytes !== state.fileSize && state.fileSize !== 0) {
      this.patchFileMessage(state.messageId, { status: 'failed' })
      this.onNotice?.('error', '文件「{name}」接收不完整，已丢弃', { name: state.fileName })
      return
    }
    const combined = new Uint8Array(state.fileSize)
    let offset = 0
    for (const chunk of state.chunks) {
      combined.set(chunk, offset)
      offset += chunk.byteLength
    }
    const blob = new Blob([combined], { type: state.mimeType })
    this.fileBlobs.set(state.messageId, { name: state.fileName, mimeType: state.mimeType, blob })
    this.patchFileMessage(state.messageId, { progress: 1, status: 'done' })
  }

  // ---------------------------------------------------------------------------
  // 本地状态与快照
  // ---------------------------------------------------------------------------

  private supportsScreenShare(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getDisplayMedia === 'function'
    )
  }

  private assertMediaSupported(): void {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前环境不支持媒体采集：请确认通过 HTTPS 或 localhost 访问，并使用最新浏览器')
    }
  }

  private mediaErrorText(err: unknown, label: string): string {
    if (!navigator.mediaDevices?.getUserMedia) {
      return '当前环境不支持媒体采集：请确认通过 HTTPS / localhost 访问页面'
    }
    const name = err && typeof err === 'object' ? (err as DOMException).name : ''
    if (name === 'NotAllowedError') return `没有${label}权限：请在浏览器地址栏权限设置里允许后重试`
    if (name === 'NotFoundError') return `找不到${label}设备：请确认设备已连接且未被独占`
    return `${label}开启失败：${err instanceof Error ? err.message : String(err)}`
  }

  private stopAllLocalMedia(): void {
    const screenAudio = this.screenAudioTrack
    this.screenAudioTrack = null
    for (const track of [this.audioTrack, this.cameraTrack, this.screenTrack, screenAudio]) {
      try {
        track?.stop()
      } catch {
        // 忽略
      }
    }
    this.disposeAudioMix()
    this.audioTrack = null
    this.cameraTrack = null
    this.screenTrack = null
    this.localAudio = false
    this.localVideo = false
  }

  private syncLocalPreview(): void {
    if (!this.localStream) this.localStream = new MediaStream()
    for (const t of this.localStream.getTracks()) {
      if (t.kind === 'video') this.localStream.removeTrack(t)
    }
    const videoTrack = this.screenTrack ?? (this.localVideo ? this.cameraTrack : null)
    if (videoTrack) this.localStream.addTrack(videoTrack)
  }

  private pushSystem(text: string): void {
    this.pushMessage({
      id: uuid(),
      kind: 'system',
      senderId: 'system',
      senderName: '',
      text,
      mine: false,
      timestamp: Date.now()
    })
  }

  private pushMessage(message: MeetingMessage): void {
    if (this.closed) return
    this.seenMessageIds.add(message.id)
    if (this.seenMessageIds.size > 2000) {
      const first = this.seenMessageIds.values().next().value
      if (first) this.seenMessageIds.delete(first)
    }
    this.messages = [...this.messages.slice(-499), message]
    this.emit()
  }

  private patchFileMessage(messageId: string, patch: Record<string, unknown>): void {
    let changed = false
    const next = this.messages.map((m) => {
      if (m.id !== messageId || m.kind !== 'file') return m
      changed = true
      return { ...m, ...patch } as MeetingMessage
    })
    if (changed) {
      this.messages = next
      this.emit()
    }
  }

  private buildSnapshot(): MeetingSnapshot {
    return {
      status: this.status,
      error: this.errorText,
      selfId: this.selfId,
      room: this.room,
      canScreenShare: this.supportsScreenShare(),
      canSelectSpeaker:
        typeof HTMLVideoElement !== 'undefined' &&
        'setSinkId' in HTMLVideoElement.prototype,
      audioInputs: this.audioInputs,
      videoInputs: this.videoInputs,
      audioOutputs: this.audioOutputs,
      selectedAudioId: this.selectedAudioId,
      selectedVideoId: this.selectedVideoId,
      selectedSinkId: this.selectedSinkId,
      localAudio: this.localAudio,
      localVideo: this.localVideo,
      localScreen: Boolean(this.screenTrack),
      localStream: this.localStream,
      peers: [...this.peers.values()].map((p) => ({
        id: p.id,
        name: p.name,
        audio: p.audio,
        video: p.video,
        screen: p.screen,
        connState: p.connState,
        stream: p.stream
      })),
      messages: this.messages
    }
  }

  private emit(): void {
    if (this.closed && this.status !== 'closed') return
    this.onChange(this.buildSnapshot())
  }
}
