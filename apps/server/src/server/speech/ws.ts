/**
 * 语音转写的 WS 通道：`/api/speech/stream`（协议见 `@fizz/contracts` 的 `speech.ts`）。
 *
 * 一连接 = 一次录音：
 * 1. 客户端先发一帧**文本** `start`（providerId / 语言 / 词表提示）；
 * 2. 服务端选 provider、开识别会话后回 `ready`，之后客户端发**二进制** Float32 PCM 帧；
 * 3. 流式适配器把中间结果以 `text` 帧推回去（非流式只有结束后的 `final`）；
 * 4. 客户端发 `stop`，服务端 `finish` 后回 `final` 并关连接。
 *
 * 为什么二进制帧直传 PCM 而不是 base64 JSON：5 分钟音频 ≈ 19MB，base64 再涨 1/3；
 * 而且 desktop 的渲染端与后端之间走 IPC 桥的二进制帧（结构化克隆），全程不落地字符串。
 *
 * 断开即放弃：连接没了就把那次转写 `cancel` 掉，别让一个没人听的会话继续占着厂商连接。
 */
import type { Duplex } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  decodeSpeechPcm,
  SPEECH_MAX_BYTES,
  SPEECH_MAX_CHUNK_BYTES,
  SPEECH_WS_PATH,
  type SpeechClientMessage,
  type SpeechServerMessage
} from '@fizz/contracts'
import { appLog } from '@fizz/workspace'
import { attachSocketHeartbeat, rejectSocket } from '../lib/ws'
import { verifyWsToken } from '../auth'
import { openTranscription, type SpeechTranscription } from './service'

/** 客户端多久没有任何音频 / 心跳就判定为「人已经不在了」（毫秒） */
const IDLE_TIMEOUT_MS = 120_000

const wss = new WebSocketServer({ noServer: true })

function send(ws: WebSocket, message: SpeechServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message))
}

/** 路径匹配（分流器只做一次字符串比较） */
export function matchSpeechPath(pathname: string): boolean {
  return pathname === SPEECH_WS_PATH
}

/**
 * 处理一条已经确认路径是语音通道的升级请求。
 *
 * ⚠️ 这里任何抛出都会变成 uncaughtException（`upgrade` 不在 Hono 的错误处理里），
 * 所以最外层必须兜住：宁可拒掉这一条连接，也别让整个服务端死。
 */
export function handleSpeechUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  url: URL,
  auth = true
): void {
  void (async () => {
    try {
      if (auth) {
        const error = await verifyWsToken(url, socket)
        if (error) {
          rejectSocket(socket, 'HTTP/1.1 401 Unauthorized\r\n\r\n')
          return
        }
      }
      wss.handleUpgrade(req, socket, head, (ws) => attach(ws))
    } catch (error) {
      appLog.error('speech', '语音通道建立失败', String(error))
      rejectSocket(socket, 'HTTP/1.1 500 Internal Server Error\r\n\r\n')
    }
  })()
}

function attach(ws: WebSocket): void {
  attachSocketHeartbeat(ws, 'speech')
  let session: SpeechTranscription | null = null
  let closed = false
  /** 收到的字节数（对齐 `SPEECH_MAX_BYTES`：一段录音的上限） */
  let received = 0
  let revision = 0
  /** 音频帧与文本帧都要串行处理：识别顺序不能乱，流式适配器也不一定可重入 */
  let chain: Promise<unknown> = Promise.resolve()
  let idleTimer: NodeJS.Timeout | null = null

  const clearIdle = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }
  const touch = (): void => {
    clearIdle()
    idleTimer = setTimeout(() => {
      appLog.warn('speech', '语音通道空闲超时，已放弃本次转写')
      void close()
    }, IDLE_TIMEOUT_MS)
    idleTimer.unref?.()
  }

  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    clearIdle()
    const current = session
    session = null
    if (current) {
      try {
        await current.cancel('连接已关闭')
      } catch {
        // 已经结束 / 适配器自己清理失败
      }
    }
    try {
      ws.close()
    } catch {
      // 已经关了
    }
  }

  const fail = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error)
    appLog.warn('speech', '语音转写失败', message)
    send(ws, { type: 'error', message })
    void close()
  }

  const enqueue = (work: () => Promise<void>): void => {
    chain = chain.then(work, work).catch(fail)
  }

  ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    touch()
    if (isBinary) {
      const bytes = Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.isBuffer(data)
          ? data
          : Buffer.from(data)
      enqueue(async () => {
        if (!session) throw new Error('还没有收到 start 帧')
        if (bytes.byteLength > SPEECH_MAX_CHUNK_BYTES) {
          throw new Error('单个音频帧过大（客户端应按 ~100ms 分片发送）')
        }
        received += bytes.byteLength
        if (received > SPEECH_MAX_BYTES) {
          throw new Error('录音超过 5 分钟上限')
        }
        const preview = await session.feed(decodeSpeechPcm(bytes))
        if (preview) {
          revision += 1
          send(ws, {
            type: 'text',
            revision,
            committed: preview.committed,
            tentative: preview.tentative
          })
        }
      })
      return
    }

    const text = Array.isArray(data)
      ? Buffer.concat(data).toString('utf8')
      : Buffer.isBuffer(data)
        ? data.toString('utf8')
        : Buffer.from(data).toString('utf8')
    let message: SpeechClientMessage
    try {
      message = JSON.parse(text) as SpeechClientMessage
    } catch {
      send(ws, { type: 'error', message: '控制帧不是合法 JSON' })
      void close()
      return
    }

    if (message.type === 'ping') {
      send(ws, { type: 'pong' })
      return
    }
    if (message.type === 'stop') {
      /*
       * 停止之后**先撤掉空闲看门狗**：这段时间在等厂商出结果（非流式服务要把整段
       * 传上去再识别，可能几十秒），期间不会再有上行帧 —— 留着看门狗就会把「正在算」
       * 误判成「人已经不在了」，然后抢在 `final` 之前把连接关掉。
       */
      clearIdle()
      enqueue(async () => {
        const current = session
        session = null
        if (!current) {
          void close()
          return
        }
        const final = await current.finish()
        send(ws, { type: 'final', text: final })
        await close()
      })
      return
    }
    if (message.type === 'start') {
      // 开跑时把上一个计时撤掉（`touch()` 已经把新的排上了）
      touch()
      enqueue(async () => {
        if (session) throw new Error('本次连接已经开始了转写')
        const started = await openTranscription({
          ...(typeof message.providerId === 'string' && message.providerId
            ? { providerId: message.providerId }
            : {}),
          ...(typeof message.language === 'string' && message.language
            ? { language: message.language }
            : {}),
          ...(Array.isArray(message.hints) && message.hints.length
            ? { hints: message.hints.filter((item): item is string => typeof item === 'string') }
            : {})
        })
        session = started
        send(ws, {
          type: 'ready',
          providerId: started.providerId,
          streaming: started.streaming,
          maxDurationSec: started.maxDurationSec
        })
      })
      return
    }

    send(ws, { type: 'error', message: '未知的控制帧' })
    void close()
  })

  // 断开（客户端关页面 / 网络断）也要收尾：不然那次转写会一直占着厂商连接
  ws.on('close', () => {
    void close()
  })
  ws.on('error', () => {
    void close()
  })

  touch()
}
