import { httpStatusOf, normalizeServerBase, type Connection } from '@fizz/agent-client/api'

function keyFor(serverBase?: string): string {
  return `fizz.mobile.connection:${encodeURIComponent(normalizeServerBase(serverBase) ?? '')}`
}

/** 身份只对原服务端有效；地址变化不能把旧 token 发往新地址。不迁移旧版单一连接记录。 */
export function loadRemoteConnection(serverBase?: string): Connection | null {
  try {
    const base = normalizeServerBase(serverBase)
    const raw = localStorage.getItem(keyFor(base))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Connection> | null
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token.trim()) return null
    if (normalizeServerBase(parsed.serverBase) !== base) return null
    return { token: parsed.token, ...(base ? { serverBase: base } : {}) }
  } catch {
    return null
  }
}

/** 失效或主动登出时只清当前地址；其它环境的身份继续保留。 */
export function saveRemoteConnection(connection: Connection | null, serverBase?: string): void {
  const base = normalizeServerBase(connection?.serverBase ?? serverBase)
  if (!connection) localStorage.removeItem(keyFor(base))
  else localStorage.setItem(keyFor(base), JSON.stringify({ token: connection.token, ...(base ? { serverBase: base } : {}) }))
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
