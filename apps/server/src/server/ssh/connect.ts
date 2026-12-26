/**
 * SSH 连接层：按跳板链逐级建连（等价 `ssh -J` / ProxyJump）。
 *
 * 职责：
 * - 解析跳板链（`jumpHostId` 逐级跟随），经上一跳的 direct-tcpip 通道接入下一跳；
 *   成环 / 超深 / 引用已删主机都给出明确报错；
 * - 连接中途失败时把已建立的中间连接全部收尾，不留半截跳板连接。
 *
 * 凭据解密在 `@fizz/workspace` 的 `resolveSshHost` 里做，这里只拿明文用、不落盘。
 *
 * 主机密钥校验（TOFU）：每一跳都在 ssh2 的 `hostVerifier` 里现算指纹并与信任库比对。
 * 已信任且一致 → 放行；指纹变更 → fail closed（疑似中间人）；未知 → 经全局状态 WS
 * 弹对话框问用户，批准后按「仅本次运行 / 永久」决定只记内存还是落库。失败一律拒绝，绝不静默放行。
 *
 * 所有调用方（终端 / SFTP / 隧道 / exec / 监控 / git / 远程工作区）第一次连一台未信任
 * 主机都会走同一个闸门、弹同一个对话框 —— 没有「无界面调用方跳过确认」的旁路。
 * 唯一的例外是**无人值守且当前没有任何前端 WS 连接**（如无人值守的后台同步）：
 * 对话框没人收到，闸门超时后按拒绝处理（fail closed）。这种场景若要连新主机，
 * 需先用交互终端确认一次，或经管理 API 预置信任。
 */
import type { Duplex } from 'node:stream'
import { Client, type ConnectConfig } from 'ssh2'
import type { SshConnectStage } from '@fizz/contracts/agent-api'
import type { ResolvedSshHost } from '@fizz/workspace'
import { appLog } from '@fizz/workspace'
import { domain } from '../state'
import { algorithmOfKey, fingerprintOfKey } from './host-key'
import {
  findSessionTrustedHostKey,
  HOST_KEY_PROMPT_TIMEOUT_MS,
  isHostKeyRejected,
  requestHostKeyCheck
} from './host-key-gate'

/** 建连失败时写进应用日志的标号（成功那条在 `connectWithJumps` 末尾记，两处共用） */
const STAGE = 'ssh'

/** 跳板链最大深度（含目标本身）；病态配置直接拒绝而不是无限展开 */
const MAX_CHAIN_DEPTH = 8

/** 已信任主机的单跳建连超时 */
const READY_TIMEOUT_MS = 20_000

/**
 * ssh2 的 readyTimeout 只在认证成功时清除，**不会因用户慢慢点确认而暂停**。
 * 未知主机要走 TOFU 弹窗（权威截止时间 HOST_KEY_PROMPT_TIMEOUT_MS），所以把
 * readyTimeout 放宽到「弹窗超时 + 握手余量」，由闸门自己的超时先到并处理。
 */
const HANDSHAKE_BUFFER_MS = 20_000
const UNKNOWN_HOST_READY_TIMEOUT_MS = HOST_KEY_PROMPT_TIMEOUT_MS + HANDSHAKE_BUFFER_MS

/**
 * 连接阶段真源在 `@fizz/contracts/agent-api`（渲染端也用同一套枚举）。
 * `resolving → handshake → authenticating` 由本模块上报；`opening-shell` / `ready`
 * 由 `session.ts` 在打开 shell 前 / shell 流建立后补上（见 `SshConnectStage`）。
 */
export type { SshConnectStage }

/** 连接阶段上报；`detail` 标注当前在连哪一跳（跳板链才有） */
export type StageReporter = (stage: SshConnectStage, detail?: string) => void

export interface ConnectedChain {
  /** 目标主机（链尾）的已就绪连接：shell 在它上面开 */
  client: Client
  /** 关闭整条链（逐跳 end；根断开时下游自然失效） */
  dispose: () => void
}

/**
 * 解析跳板链：根跳板在前、目标主机在最后。逐级跟随 `jumpHostId`。
 * 成环 / 超深 / 引用不存在的配置同步抛错（错误信息直接展示给用户）。
 */
function resolveChain(host: ResolvedSshHost): ResolvedSshHost[] {
  const chain: ResolvedSshHost[] = [host]
  const visited = new Set([host.id])
  let cursor = host
  while (cursor.jumpHostId) {
    if (chain.length >= MAX_CHAIN_DEPTH) {
      throw new Error(`跳板链超过 ${MAX_CHAIN_DEPTH} 层，请检查主机配置`)
    }
    if (visited.has(cursor.jumpHostId)) {
      throw new Error('跳板链存在循环引用，请检查各主机的跳板设置')
    }
    const next = domain.resolveSshHost(cursor.jumpHostId)
    visited.add(next.id)
    chain.unshift(next)
    cursor = next
  }
  return chain
}

/** 单跳连接参数（凭据 + 可选 sock：上一跳开出的转发通道） */
export function buildHopConfig(hop: ResolvedSshHost, sock?: Duplex): ConnectConfig {
  const config: ConnectConfig = {
    host: hop.host,
    port: hop.port || 22,
    username: hop.username,
    // ssh2 要毫秒。0 = 关闭保活，必须原样传 0 —— 这里再兜底 30 秒等于关不掉
    // （配置层 `normalizeKeepalive` 已经保证缺省是 30，走到这里 0 只能是用户显式配的）
    keepaliveInterval: hop.keepaliveInterval > 0 ? hop.keepaliveInterval * 1000 : 0,
    readyTimeout: READY_TIMEOUT_MS
  }
  if (hop.authType === 'privateKey' && hop.privateKey) {
    config.privateKey = hop.privateKey
    if (hop.passphrase) config.passphrase = hop.passphrase
  } else if (hop.password) {
    config.password = hop.password
  }
  if (sock) config.sock = sock
  return config
}

/** 主机密钥校验失败的原因，用来把 ssh2 那句笼统的 "Host key verification failed" 补成可操作提示 */
export type HostKeyRejectReason = 'mismatch' | 'timeout' | 'cancelled' | 'rejected'

/** 被哪台主机（host:port）的密钥校验拒绝：挂在抛出的 Error 上供调用方（如监控）识别并停重试 */
export interface HostKeyRejectionMeta {
  host: string
  port: number
}

type HostKeyError = Error & { hostKeyRejection?: HostKeyRejectionMeta }

/** 若错误来自主机密钥校验（变更 / 拒绝 / 超时 / 取消），返回对应主机身份；否则 null */
export function hostKeyRejectionOf(err: unknown): HostKeyRejectionMeta | null {
  return err instanceof Error ? ((err as HostKeyError).hostKeyRejection ?? null) : null
}

/**
 * 带主机密钥校验的连接参数：在 `buildHopConfig` 之上装 async `hostVerifier` 并按
 * 「是否已信任」放宽 readyTimeout。原 `buildHopConfig` 保持不动（其单测依赖它）。
 *
 * ⚠️ verifier 内**重新读信任库**（TOCTOU）：预查只用来定 readyTimeout，真正的放行 /
 * 拒绝以验证时刻读到的指纹为准。
 */
function buildVerifiedHopConfig(
  hop: ResolvedSshHost,
  sock: Duplex | undefined,
  detail: string | undefined,
  signal: AbortSignal | undefined,
  onReject: (reason: HostKeyRejectReason) => void,
  promptOnRejected: boolean
): ConnectConfig {
  const config = buildHopConfig(hop, sock)
  const port = hop.port || 22
  const label = detail ?? `${hop.username}@${hop.host}:${port}`
  const known =
    domain.findTrustedHostKey(hop.host, port) ?? findSessionTrustedHostKey(hop.host, port)
  config.readyTimeout = known ? READY_TIMEOUT_MS : UNKNOWN_HOST_READY_TIMEOUT_MS

  config.hostVerifier = (key: Buffer, cb: (ok: boolean) => void) => {
    if (signal?.aborted) {
      onReject('cancelled')
      cb(false)
      return
    }
    const fingerprint = fingerprintOfKey(key)
    const algorithm = algorithmOfKey(key)
    const stored =
      domain.findTrustedHostKey(hop.host, port) ?? findSessionTrustedHostKey(hop.host, port)
    if (stored) {
      if (stored.fingerprint === fingerprint) {
        cb(true)
        return
      }
      appLog.error(
        STAGE,
        'SSH 主机密钥变更',
        `${label}\n原信任 ${stored.fingerprint}（${stored.algorithm}）\n实到 ${fingerprint}（${algorithm}）\n疑似中间人攻击，已拒绝连接`
      )
      onReject('mismatch')
      cb(false)
      return
    }

    requestHostKeyCheck({
      host: hop.host,
      port,
      fingerprint,
      algorithm,
      ...(promptOnRejected ? { force: true } : {}),
      ...(detail ? { hopLabel: detail } : {}),
      ...(signal ? { signal } : {})
    })
      .then((decision) => {
        if (signal?.aborted) {
          onReject('cancelled')
          cb(false)
          return
        }
        if (decision.approved) {
          // 仅本次运行只在闸门内存里记指纹；只有永久信任（remember 缺省 / true）才落库
          if (decision.remember !== false) {
            domain.trustHostKey({ host: hop.host, port, fingerprint, algorithm })
          }
          cb(true)
          return
        }
        if (decision.reason === 'timeout' || decision.reason === 'cancelled' || decision.reason === 'mismatch') {
          onReject(decision.reason)
        } else {
          onReject('rejected')
        }
        cb(false)
      })
      .catch(() => {
        onReject('rejected')
        cb(false)
      })
  }
  return config
}

/** 把主机密钥拒绝原因拼进 ssh2 的错误文案，让无界面调用方也知道下一步怎么做 */
function withHostKeyHint(message: string, reason?: HostKeyRejectReason): string {
  switch (reason) {
    case 'mismatch':
      return `${message}：主机密钥已变更，疑似中间人攻击，已拒绝`
    case 'timeout':
      return `${message}：等待主机密钥确认超时（请先用终端连接这台主机，在弹窗中确认信任后重试）`
    case 'cancelled':
      return `${message}：连接已取消`
    case 'rejected':
      return `${message}：用户拒绝信任该主机密钥`
    default:
      return message
  }
}

/**
 * 建立到目标主机的连接（必要时经跳板链）。
 *
 * 单跳时序列：resolving → handshake → authenticating → ready。
 * 多跳时每跳重放该序列，`detail` 标注「第 N/M 跳：user@host」。
 */
export async function connectWithJumps(
  host: ResolvedSshHost,
  opts: {
    onStage?: StageReporter
    /** 取消信号：终止握手、跳板转发和在途的主机密钥确认 */
    signal?: AbortSignal
    /**
     * 显式用户操作（打开 SSH 终端）：忽略该主机此前的拒绝记录，重新弹确认框。
     * 后台自动重试（监控 / SFTP / 巡检）一律不传，避免反复弹框。
     */
    promptOnRejected?: boolean
  } = {}
): Promise<ConnectedChain> {
  const chain = resolveChain(host)
  const total = chain.length
  const clients: Client[] = []

  const dispose = (): void => {
    for (const client of clients) {
      try {
        client.end()
      } catch {
        // 可能已在失败流程中关闭
      }
    }
  }

  // 不仅取消指纹弹窗：认证/forwardOut 也可能一直没有回调，必须主动拒绝并收掉整条链。
  const wait = <T>(run: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      dispose()
      reject(new Error('连接已取消'))
    }
    if (opts.signal?.aborted) {
      onAbort()
      return
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    void run().then(resolve, reject).finally(() => opts.signal?.removeEventListener('abort', onAbort))
  })

  const hopDetail = (hop: ResolvedSshHost, index: number): string | undefined =>
    total > 1 ? `第 ${index + 1}/${total} 跳：${hop.username}@${hop.host}` : undefined

  /** 这条链给日志看的落款（带跳板链时把链一起写上，否则「连不上」看不出在连哪儿） */
  const chainLabel =
    total > 1
      ? `${host.username}@${host.host}:${host.port || 22}（经 ${chain
          .slice(0, -1)
          .map((hop) => `${hop.username}@${hop.host}`)
          .join(' → ')}）`
      : `${host.username}@${host.host}:${host.port || 22}`

  /** 连接单跳；返回 ready 的 Client。`sock` 为上一跳开出的转发通道（首跳为空） */
  const connectHop = (hop: ResolvedSshHost, index: number, sock?: Duplex): Promise<Client> =>
    new Promise<Client>((resolve, reject) => {
      if (opts.signal?.aborted) {
        reject(new Error('连接已取消'))
        return
      }
      const port = hop.port || 22
      let settled = false
      let hostKeyRejectReason: HostKeyRejectReason | undefined
      const fail = (err: Error | string): void => {
        if (settled) return
        settled = true
        const error = err instanceof Error ? err : new Error(err)
        if (hostKeyRejectReason) {
          ;(error as HostKeyError).hostKeyRejection = { host: hop.host, port }
        }
        reject(error)
      }
      // 此前已被拒绝 / 取消 / 超时过且不是显式用户重试：不必再握手去问一遍，
      // 直接 fail closed（监控 / 巡检的定时重连不会反复弹窗、也不白连远端）。
      if (
        !opts.promptOnRejected &&
        !domain.findTrustedHostKey(hop.host, port) &&
        !findSessionTrustedHostKey(hop.host, port) &&
        isHostKeyRejected(hop.host, port)
      ) {
        hostKeyRejectReason = 'rejected'
        const message = withHostKeyHint(`连接 ${hop.username}@${hop.host}:${port} 失败`, 'rejected')
        if (index === 0) {
          fail(message)
        } else {
          const via = chain[index - 1]
          fail(`经跳板机 ${via.username}@${via.host} 连接 ${hop.host}:${port} 失败：${message}`)
        }
        return
      }
      const client = new Client()
      clients.push(client)
      const detail = hopDetail(hop, index)
      client
        .on('connect', () => opts.onStage?.('handshake', detail))
        .on('handshake', () => opts.onStage?.('authenticating', detail))
        .on('ready', () => {
          settled = true
          resolve(client)
        })
        .on('error', (err: Error) => {
          const message = withHostKeyHint(err.message, hostKeyRejectReason)
          if (index === 0) {
            fail(message)
            return
          }
          const via = chain[index - 1]
          fail(
            `经跳板机 ${via.username}@${via.host} 连接 ${hop.host}:${hop.port || 22} 失败：${message}`
          )
        })
        .on('close', () => fail(withHostKeyHint('连接在建立过程中被关闭', hostKeyRejectReason)))
        .connect(
          buildVerifiedHopConfig(
            hop,
            sock,
            detail,
            opts.signal,
            (reason) => {
              hostKeyRejectReason = reason
            },
            opts.promptOnRejected === true
          )
        )
    })

  let upstream: Duplex | undefined
  let lastClient: Client | null = null
  try {
    for (let i = 0; i < total; i++) {
      const hop = chain[i]
      const detail = hopDetail(hop, i)
      opts.onStage?.('resolving', detail)
      if (i > 0) {
        // 经上一跳开一条到本跳的 direct-tcpip 通道，作为本跳的 sock
        const via = chain[i - 1]
        upstream = await wait(() => new Promise<Duplex>((resolve, reject) => {
          lastClient!.forwardOut('127.0.0.1', 0, hop.host, hop.port || 22, (err, stream) => {
            if (opts.signal?.aborted) {
              stream?.destroy()
              reject(new Error('连接已取消'))
              return
            }
            if (err || !stream) {
              reject(
                new Error(
                  `经跳板机 ${via.username}@${via.host} 无法连接 ${hop.host}:${hop.port || 22}：` +
                    `${err?.message ?? '通道建立失败'}`
                )
              )
              return
            }
            resolve(stream)
          })
        }))
      }
      lastClient = await wait(() => connectHop(hop, i, upstream))
    }
  } catch (err) {
    dispose()
    const error = err instanceof Error ? err : new Error(String(err))
    // 这里是**所有** SSH 连接（终端 / SFTP / 隧道 / 监控）的唯一建连入口，
    // 所以失败在这一处记就够，别在调用方各记一份（同一次失败会重复好几条）
    appLog.error(STAGE, 'SSH 连接失败', `${chainLabel}\n${error.message}`)
    throw error
  }

  // 成功也记一条：它在日志面板里是「这台机器什么时候被连过」的唯一痕迹
  appLog.info(STAGE, 'SSH 已连接', chainLabel)
  return { client: clients[clients.length - 1]!, dispose }
}
