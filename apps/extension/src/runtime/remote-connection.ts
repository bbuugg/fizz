/**
 * 扩展版的远程连接记录（与 `apps/mobile/src/runtime/remote-connection.ts` 同一套 API）。
 *
 * 为什么要单独一份：手机版 UI 里 `ConnectGate` 直接引 `@/runtime/remote-connection`
 * 与 `@/server-url`，而扩展必须把身份留在自己的 `fizz.ext.*` 命名空间下。构建期用
 * alias 把这两个精确路径换成本工程实现，其余 `@/*` 全部指向 `apps/mobile/src`。
 *
 * 与手机版的唯一差别是键名：手机按服务端地址分键（`fizz.mobile.connection:<base>`），
 * 扩展历史上只有一条 `fizz.ext.connection`（JSON 里带 `serverBase`），这里保留那条键
 * 并继续校验 `serverBase` —— 地址变了就不能把旧 token 发给新地址，但老用户升级后
 * 不用重新登录。`serverBase` 不传时读原始记录（启动时用它兜底找上次的地址）。
 */
import { httpStatusOf, normalizeServerBase, type Connection } from '@fizz/agent-client/api'

const CONNECTION_KEY = 'fizz.ext.connection'

function readStored(): Connection | null {
  try {
    const raw = localStorage.getItem(CONNECTION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Connection> | null
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token.trim()) return null
    const serverBase = normalizeServerBase(parsed.serverBase)
    return { token: parsed.token, ...(serverBase ? { serverBase } : {}) }
  } catch {
    return null
  }
}

/** 身份只对原服务端有效；地址变化不能把旧 token 发往新地址。 */
export function loadRemoteConnection(serverBase?: string): Connection | null {
  const stored = readStored()
  if (!stored) return null
  const base = normalizeServerBase(serverBase)
  if (base !== undefined && stored.serverBase !== base) return null
  return { token: stored.token, ...(stored.serverBase ? { serverBase: stored.serverBase } : {}) }
}

/** 失效或主动登出时删除当前记录。 */
export function saveRemoteConnection(connection: Connection | null, serverBase?: string): void {
  if (!connection) {
    localStorage.removeItem(CONNECTION_KEY)
    return
  }
  const base = normalizeServerBase(connection.serverBase ?? serverBase)
  localStorage.setItem(
    CONNECTION_KEY,
    JSON.stringify({ token: connection.token, ...(base ? { serverBase: base } : {}) })
  )
}

/** 网络故障不等于身份失效；只有服务端明确返回 401 才删除当前身份。 */
export async function restoreRemoteConnection(
  serverBase: string | undefined,
  verify: (connection: Connection) => Promise<unknown>
): Promise<Connection | null> {
  const connection = loadRemoteConnection(serverBase)
  if (!connection) return null
  try {
    await verify(connection)
    return connection
  } catch (error) {
    if (httpStatusOf(error) !== 401) throw error
    saveRemoteConnection(null, serverBase)
    return null
  }
}
