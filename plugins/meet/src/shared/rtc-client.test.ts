/**
 * 防回归：部分浏览器（手机浏览器 / 非安全上下文 / WebView）只有 getUserMedia 或两者都无，
 * 没有 getDisplayMedia —— 点「共享屏幕」不得抛 `getDisplayMedia is not a function`，
 * 而应给出明确中文提示并静默返回，也不能误调摄像头采集。停止共享后本地预览与按钮须同步恢复。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MeshMeetingClient, type MeetingSnapshot } from './rtc-client'

function makeClient(onNotice: (kind: string, text: string) => void, onChange: (snap: MeetingSnapshot) => void = () => {}) {
  const fakeSocket = {
    send: vi.fn(),
    onMessage: () => () => undefined,
    onClose: () => () => undefined,
    close: vi.fn()
  }
  return new MeshMeetingClient({
    room: 'r1',
    name: '测试',
    openSocket: () => fakeSocket as never,
    onChange,
    onNotice
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each(['浏览器', '会议按钮'])('%s停止共享后立即更新本地状态并恢复原预览', async source => {
  const screen = { kind: 'video', onended: null as (() => void) | null, stop: vi.fn() }
  const camera = { kind: 'video', enabled: true }
  const capture = vi.fn(async () => ({ getVideoTracks: () => [screen] }))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(), getDisplayMedia: capture } })
  vi.stubGlobal('MediaStream', class {
    tracks = new Set<MediaStreamTrack>()
    getTracks() { return [...this.tracks] }
    addTrack(track: MediaStreamTrack) { this.tracks.add(track) }
    removeTrack(track: MediaStreamTrack) { this.tracks.delete(track) }
  })
  const update = vi.fn<(snap: MeetingSnapshot) => void>()
  const client = makeClient(vi.fn(), update)
  const restoreCamera = source === '浏览器'
  if (restoreCamera) Object.assign(client, { localVideo: true, cameraTrack: camera })
  await client.toggleScreen()
  expect(update.mock.calls.at(-1)?.[0].localScreen).toBe(true)
  if (restoreCamera) screen.onended!()
  else await client.toggleScreen()
  const snap = update.mock.calls.at(-1)![0]
  expect(snap.localScreen).toBe(false)
  expect(snap.localStream?.getTracks()).toEqual(restoreCamera ? [camera] : [])
  await client.toggleScreen(false) // 浏览器停止后，界面尚未重绘时又点了结束共享
  expect(capture).toHaveBeenCalledOnce()
})

// 防止授权完成前退会或连点采集导致无人持有的媒体轨仍占用设备。
it.each(['toggleAudio', 'toggleVideo', 'toggleScreen'] as const)('%s 退会后释放迟到的媒体轨', async (method) => {
  const track = { stop: vi.fn() }
  const capture = vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [track] }))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture, getDisplayMedia: capture } })
  const client = makeClient(vi.fn())
  const requests = [client[method](), client[method]()]
  client.leave()
  await Promise.all(requests)
  expect(track.stop).toHaveBeenCalledOnce()
  expect(capture).toHaveBeenCalledOnce()
})

it('入房信令查询串带房间密码并正确编码；无密码时不带 password 参数', () => {
  vi.stubGlobal('navigator', {})
  const queries: string[] = []
  const fakeSocket = {
    send: vi.fn(),
    onMessage: () => () => undefined,
    onClose: () => () => undefined,
    close: vi.fn()
  }
  const withPassword = new MeshMeetingClient({
    room: 'r1',
    name: '测 试',
    password: 'p@ss & 1',
    openSocket: (query) => {
      queries.push(query ?? '')
      return fakeSocket as never
    },
    onChange: () => {}
  })
  withPassword.start()
  withPassword.leave()
  const params = new URLSearchParams(queries[0])
  expect(params.get('room')).toBe('r1')
  expect(params.get('name')).toBe('测 试')
  expect(params.get('password')).toBe('p@ss & 1')

  const noPassword = new MeshMeetingClient({
    room: 'r1',
    name: '测 试',
    openSocket: (query) => {
      queries.push(query ?? '')
      return fakeSocket as never
    },
    onChange: () => {}
  })
  noPassword.start()
  noPassword.leave()
  expect(new URLSearchParams(queries[1]).has('password')).toBe(false)
})

it('外部信令 welcome 未带 iceServers 时保留插件配置兜底，带了则以服务器下发为准', () => {
  const fallback = [{ urls: 'turn:turn.local:3478', username: 'u', credential: 'p' }]
  const client = new MeshMeetingClient({
    room: 'r1',
    name: '测试',
    openSocket: () => ({} as never),
    onChange: () => {},
    iceServers: fallback
  })
  const handle = (msg: Record<string, unknown>) =>
    (client as unknown as { handleServerMessage(text: string): void }).handleServerMessage(
      JSON.stringify(msg)
    )
  handle({ type: 'welcome', selfId: 'me' })
  expect((client as unknown as { iceServers: unknown }).iceServers).toEqual(fallback)
  const fromServer = [{ urls: 'stun:external.example.com:3478' }]
  handle({ type: 'welcome', selfId: 'me', iceServers: fromServer })
  expect((client as unknown as { iceServers: unknown }).iceServers).toEqual(fromServer)
})

it('分片进度递增，单个接收端断线不能误报成功，也不阻塞下一次发送', async () => {
  const client = makeClient(vi.fn())
  const channel = { readyState: 'open', bufferedAmount: 0, send: vi.fn() }
  const peer = { id: 'p', channel, fileChain: Promise.resolve() }
  Object.assign(client, { status: 'connected', peers: new Map([['p', peer]]) })
  const file = new File([new Uint8Array(512 * 1024)], 'demo')
  const patch = vi.spyOn(client as any, 'patchFileMessage')
  channel.send.mockImplementationOnce(() => { throw new Error('closed') })
  await client.sendFiles([file])
  expect(patch.mock.calls.at(-1)?.[1]).toMatchObject({ status: 'failed' })
  patch.mockClear()
  await client.sendFiles([file])
  const progress = patch.mock.calls.map(([, item]) => item.progress).filter(n => n < 1)
  expect(progress.length).toBeGreaterThan(1)
  expect(progress[1]).toBeGreaterThan(progress[0])
  expect(patch.mock.calls.at(-1)?.[1]).toMatchObject({ status: 'done' })
})

describe('不支持 getDisplayMedia 的环境', () => {
  it('只有 getUserMedia 的浏览器：不抛错、不调 getUserMedia、提示不支持屏幕共享', async () => {
    const getUserMedia = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const notices: Array<{ kind: string; text: string }> = []
    const client = makeClient((kind, text) => notices.push({ kind, text }))

    await expect(client.toggleScreen()).resolves.toBeUndefined()
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(notices).toHaveLength(1)
    expect(notices[0]!.kind).toBe('info')
    expect(notices[0]!.text).toContain('不支持网页屏幕共享')
  })

  it('无 mediaDevices 对象的环境同样安全返回', async () => {
    vi.stubGlobal('navigator', {})
    const notices: string[] = []
    const client = makeClient((_kind, text) => notices.push(text))
    await expect(client.toggleScreen()).resolves.toBeUndefined()
    expect(notices[0]).toContain('getDisplayMedia')
  })

  it('用户取消屏幕选择（NotAllowedError / Electron Invalid capture constraints）不弹错误提示', async () => {
    for (const rejection of [
      Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }),
      Object.assign(new Error('Invalid capture constraints'), { name: 'TypeError' })
    ]) {
      vi.stubGlobal('navigator', {
        mediaDevices: {
          getUserMedia: vi.fn(),
          getDisplayMedia: vi.fn(async () => {
            throw rejection
          })
        }
      })
      const notices: Array<{ kind: string; text: string }> = []
      const client = makeClient((kind, text) => notices.push({ kind, text }))
      await client.toggleScreen()
      expect(notices).toEqual([])
    }
  })
})

it('共享系统声音与麦克风经 WebAudio 混成一路发送，停止共享后切回麦克风', async () => {
  const video = { kind: 'video', readyState: 'live', stop: vi.fn(), onended: null }
  const screenAudio = { kind: 'audio', readyState: 'live', stop: vi.fn(), onended: null }
  const mixTrack = { kind: 'audio', stop: vi.fn() }
  const mic = { kind: 'audio', enabled: true }
  const capture = vi.fn(async () => ({
    getVideoTracks: () => [video],
    getAudioTracks: () => [screenAudio],
    getTracks: () => [video, screenAudio]
  }))
  const gains: Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn> }> = []
  const sources: Array<{ connect: ReturnType<typeof vi.fn> }> = []
  const close = vi.fn(async () => undefined)
  vi.stubGlobal('window', { fizzDisplayPicker: {} })
  vi.stubGlobal('navigator', {
    userAgent: 'Windows',
    mediaDevices: { getUserMedia: vi.fn(), getDisplayMedia: capture }
  })
  vi.stubGlobal('MediaStream', class {
    tracks = new Set<MediaStreamTrack>()
    getTracks() { return [...this.tracks] }
    getAudioTracks() { return [...this.tracks].filter((t) => t.kind === 'audio') }
    addTrack(track: MediaStreamTrack) { this.tracks.add(track) }
    removeTrack(track: MediaStreamTrack) { this.tracks.delete(track) }
  })
  vi.stubGlobal('AudioContext', class {
    createMediaStreamDestination() { return { stream: { getAudioTracks: () => [mixTrack] } } }
    createGain() {
      const node = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }
      gains.push(node)
      return node
    }
    createMediaStreamSource() {
      const node = { connect: vi.fn(), disconnect: vi.fn() }
      sources.push(node)
      return node
    }
    async resume() {}
    async close() { await close() }
  })
  const client = makeClient(vi.fn())
  Object.assign(client, { audioTrack: mic, localAudio: true })
  await client.toggleScreen()
  expect(sources).toHaveLength(2)
  expect(gains.every((node) => node.connect.mock.calls.length > 0)).toBe(true)
  expect((client as unknown as { audioOutTrack(): unknown }).audioOutTrack()).toBe(mixTrack)

  await client.toggleScreen(false)
  expect((client as unknown as { audioOutTrack(): unknown }).audioOutTrack()).toBe(mic)
  expect(screenAudio.stop).toHaveBeenCalled()
  expect(close).toHaveBeenCalled()
})

it('系统声音接入混音失败时不发送无声混音轨，退回麦克风并提示', async () => {
  const video = { kind: 'video', readyState: 'live', stop: vi.fn(), onended: null }
  const screenAudio = { kind: 'audio', readyState: 'live', stop: vi.fn(), onended: null }
  const mixTrack = { kind: 'audio', stop: vi.fn() }
  const mic = { kind: 'audio', enabled: true }
  const capture = vi.fn(async () => ({
    getVideoTracks: () => [video],
    getAudioTracks: () => [screenAudio],
    getTracks: () => [video, screenAudio]
  }))
  let sourceCalls = 0
  vi.stubGlobal('window', { fizzDisplayPicker: {} })
  vi.stubGlobal('navigator', {
    userAgent: 'Windows',
    mediaDevices: { getUserMedia: vi.fn(), getDisplayMedia: capture }
  })
  vi.stubGlobal('MediaStream', class {
    tracks = new Set<MediaStreamTrack>()
    getTracks() { return [...this.tracks] }
    addTrack(track: MediaStreamTrack) { this.tracks.add(track) }
    removeTrack(track: MediaStreamTrack) { this.tracks.delete(track) }
  })
  vi.stubGlobal('AudioContext', class {
    createMediaStreamDestination() { return { stream: { getAudioTracks: () => [mixTrack] } } }
    createGain() { return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() } }
    createMediaStreamSource() {
      sourceCalls += 1
      // 麦克风源正常，系统声音源接入失败
      if (sourceCalls > 1) throw new Error('screen audio source failed')
      return { connect: vi.fn(), disconnect: vi.fn() }
    }
    async resume() {}
    async close() {}
  })
  const notices: Array<{ kind: string; text: string }> = []
  const client = makeClient((kind, text) => notices.push({ kind, text }))
  Object.assign(client, { audioTrack: mic, localAudio: true })
  await client.toggleScreen()
  expect((client as unknown as { audioOutTrack(): unknown }).audioOutTrack()).toBe(mic)
  expect(notices.some((item) => item.kind === 'info' && item.text.includes('系统声音'))).toBe(true)
  await client.toggleScreen(false)
})

it('麦克风采集约束开启回声消除 / 降噪 / 自动增益', async () => {
  const audio = { kind: 'audio', readyState: 'live', enabled: true, stop: vi.fn(), onended: null }
  const getUserMedia = vi.fn(async () => ({ getAudioTracks: () => [audio] }))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('MediaStream', class {
    tracks = new Set<MediaStreamTrack>()
    getTracks() { return [...this.tracks] }
    addTrack(track: MediaStreamTrack) { this.tracks.add(track) }
    removeTrack(track: MediaStreamTrack) { this.tracks.delete(track) }
  })
  const client = makeClient(vi.fn())
  await client.toggleAudio()
  expect(getUserMedia.mock.calls[0]?.[0]).toMatchObject({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  })
})

it('系统声音混音不可用且同时有麦克风时退回麦克风并提示系统声音未能共享', async () => {
  const video = { kind: 'video', readyState: 'live', stop: vi.fn(), onended: null }
  const screenAudio = { kind: 'audio', readyState: 'live', stop: vi.fn(), onended: null }
  const mic = { kind: 'audio', enabled: true }
  const capture = vi.fn(async () => ({
    getVideoTracks: () => [video],
    getAudioTracks: () => [screenAudio],
    getTracks: () => [video, screenAudio]
  }))
  vi.stubGlobal('window', { fizzDisplayPicker: {} })
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    mediaDevices: { getUserMedia: vi.fn(), getDisplayMedia: capture }
  })
  vi.stubGlobal('MediaStream', class {
    tracks = new Set<MediaStreamTrack>()
    getTracks() { return [...this.tracks] }
    addTrack(track: MediaStreamTrack) { this.tracks.add(track) }
    removeTrack(track: MediaStreamTrack) { this.tracks.delete(track) }
  })
  vi.stubGlobal('AudioContext', undefined)
  const notices: Array<{ kind: string; text: string }> = []
  const client = makeClient((kind, text) => notices.push({ kind, text }))
  Object.assign(client, { audioTrack: mic, localAudio: true })
  await client.toggleScreen()
  expect((client as unknown as { audioOutTrack(): unknown }).audioOutTrack()).toBe(mic)
  expect(notices.some((item) => item.kind === 'info' && item.text.includes('系统声音'))).toBe(true)
  await client.toggleScreen(false)
})

it('Windows 桌面壳共享屏幕时请求系统声音并在停止共享后释放音轨', async () => {
  const video = { kind: 'video', readyState: 'live', stop: vi.fn(), onended: null }
  const audio = { kind: 'audio', readyState: 'live', stop: vi.fn(), onended: null }
  const capture = vi.fn(async (_options?: unknown) => ({
    getVideoTracks: () => [video],
    getAudioTracks: () => [audio],
    getTracks: () => [video, audio]
  }))
  vi.stubGlobal('window', { fizzDisplayPicker: {} })
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    mediaDevices: { getUserMedia: vi.fn(), getDisplayMedia: capture }
  })
  vi.stubGlobal('MediaStream', class {
    tracks = new Set<MediaStreamTrack>()
    getTracks() { return [...this.tracks] }
    addTrack(track: MediaStreamTrack) { this.tracks.add(track) }
    removeTrack(track: MediaStreamTrack) { this.tracks.delete(track) }
  })
  vi.stubGlobal('AudioContext', undefined)
  const client = makeClient(vi.fn())
  await client.toggleScreen()
  expect(capture).toHaveBeenCalledWith({ video: true, audio: true })
  expect((client as unknown as { screenAudioTrack: unknown }).screenAudioTrack).toBe(audio)
  expect((client as unknown as { audioOutTrack(): unknown }).audioOutTrack()).toBe(audio)
  await client.toggleScreen(false)
  expect(audio.stop).toHaveBeenCalled()
  expect((client as unknown as { screenAudioTrack: unknown }).screenAudioTrack).toBeNull()
})
