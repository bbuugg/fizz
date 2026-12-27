/**
 * 「接口调试」插件的服务端半。
 *
 * - HTTP 发送 / 取消：`http.send` / `http.abort`（请求由服务端发出，绕开渲染端 CORS）；
 * - WebSocket 调试中继：`ctx.ws.handle` 在 `/api/plugins/ws/api-client` 上中继目标连接；
 * - 分组 / 请求 / 历史：落在 `ctx.storage`（宿主分配的 `<数据目录>/plugins/api-client`）；
 * - 数据变更后经 `ctx.stream.emit('data-changed')` 通知侧栏刷新。
 */
import { randomUUID } from 'node:crypto'
import { executeHttp } from './http'
import { registerApiTransfer } from './transfer'
import type {
  ApiData,
  ApiFormField,
  ApiGroup,
  ApiHeaderPair,
  ApiHistoryEntry,
  ApiHttpRequest,
  ApiRequestEntry,
  WsEvent,
  WsRelayClientMessage,
} from '../shared/types'

const DATA_FILE = 'api-data.json'
const HISTORY_LIMIT = 50

function asObj(v: unknown): Record<string, any> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null
}
function asStr(v: unknown): string {
  return typeof v === 'string' ? v : ''
}
function emptyData(): ApiData {
  return { groups: [], requests: [], history: [] }
}

function normalizeData(raw: unknown): ApiData {
  const obj = asObj(raw) ?? {}
  return {
    groups: Array.isArray(obj.groups) ? (obj.groups as ApiGroup[]) : [],
    requests: Array.isArray(obj.requests) ? (obj.requests as ApiRequestEntry[]) : [],
    history: Array.isArray(obj.history) ? (obj.history as ApiHistoryEntry[]) : [],
  }
}

/** 去掉表单文件字段里的 base64 内容（落盘 / 历史只留文件名） */
function stripFileData(fields: ApiFormField[] | undefined): ApiFormField[] | undefined {
  if (!Array.isArray(fields)) return undefined
  return fields.map((f) => {
    const { dataBase64: _drop, ...rest } = f
    return rest
  })
}

function stripRequestFileData(req: ApiRequestEntry): ApiRequestEntry {
  return {
    ...req,
    ...(req.bodyFormFields ? { bodyFormFields: stripFileData(req.bodyFormFields) } : {}),
  }
}

interface TargetSocket {
  readyState: number
  protocol: string
  send(data: string | Uint8Array): void
  close(code?: number, reason?: string): void
}

/** 连接外部 WebSocket：优先 ws 包（支持自定义握手头 / 跳过 TLS 校验），拿不到降级全局 WebSocket */
async function connectTarget(
  emit: (event: WsEvent) => void,
  connId: string,
  options: {
    url?: string
    headers?: Record<string, string>
    protocols?: string[]
    rejectUnauthorized?: boolean
  },
  setTarget: (socket: TargetSocket | null) => void
): Promise<void> {
  const url = asStr(options.url).trim()
  if (!url) {
    emit({ connId, type: 'error', message: '请填写 WebSocket 地址' })
    return
  }
  if (!/^wss?:\/\//i.test(url)) {
    emit({ connId, type: 'error', message: '地址需以 ws:// 或 wss:// 开头' })
    return
  }
  const headers = options.headers ?? {}
  const headerCount = Object.keys(headers).length
  const protocols = (options.protocols ?? []).map((p) => p.trim()).filter(Boolean)

  const wsMod = (await import('ws').catch(() => null)) as {
    WebSocket?: new (
      u: string,
      p?: string | string[],
      o?: Record<string, unknown>
    ) => any
  } | null

  let warning: string | undefined
  if (wsMod?.WebSocket) {
    try {
      const init: Record<string, unknown> = {}
      if (headerCount) init.headers = headers
      if (options.rejectUnauthorized === false && /^wss:\/\//i.test(url)) {
        init.rejectUnauthorized = false
      }
      const socket = new wsMod.WebSocket(url, protocols.length ? protocols : undefined, init)
      const target: TargetSocket = {
        get readyState() {
          return socket.readyState
        },
        get protocol() {
          return socket.protocol || ''
        },
        send(data) {
          socket.send(data)
        },
        close(code, reason) {
          socket.close(code, reason)
        },
      }
      setTarget(target)
      socket.on('open', () => {
        emit({ connId, type: 'open', protocol: socket.protocol || '' })
      })
      socket.on('message', (data: unknown, isBinary: boolean) => {
        if (!isBinary) {
          const text = typeof data === 'string' ? data : Buffer.from(data as Buffer).toString('utf8')
          emit({
            connId,
            type: 'message',
            data: text,
            encoding: 'text',
            bytes: Buffer.byteLength(text, 'utf8'),
            at: Date.now(),
          })
          return
        }
        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data as ArrayBuffer)
        emit({
          connId,
          type: 'message',
          data: buf.toString('base64'),
          encoding: 'base64',
          bytes: buf.byteLength,
          at: Date.now(),
        })
      })
      socket.on('close', (code: number, reason: Buffer) => {
        setTarget(null)
        emit({
          connId,
          type: 'close',
          code: typeof code === 'number' ? code : 1006,
          reason: reason?.toString?.('utf8') ?? '',
          at: Date.now(),
        })
      })
      socket.on('error', (err: unknown) => {
        emit({
          connId,
          type: 'error',
          message: err instanceof Error ? err.message : '连接出错',
        })
      })
      return
    } catch (e) {
      emit({ connId, type: 'error', message: e instanceof Error ? e.message : String(e) })
      return
    }
  }

  const GlobalWs = (globalThis as any).WebSocket as
    | (new (u: string, p?: string[]) => any)
    | undefined
  if (!GlobalWs) {
    emit({ connId, type: 'error', message: '当前环境不支持 WebSocket' })
    return
  }
  if (headerCount) warning = `当前环境缺少 ws 模块，已忽略 ${headerCount} 个自定义请求头`
  try {
    const socket = new GlobalWs(url, protocols.length ? protocols : undefined)
    socket.binaryType = 'arraybuffer'
    const target: TargetSocket = {
      get readyState() {
        return socket.readyState
      },
      get protocol() {
        return socket.protocol || ''
      },
      send(data) {
        socket.send(data)
      },
      close(code, reason) {
        socket.close(code, reason)
      },
    }
    setTarget(target)
    socket.onopen = () => {
      emit({
        connId,
        type: 'open',
        protocol: socket.protocol || '',
        ...(warning ? { warning } : {}),
      })
    }
    socket.onmessage = (raw: any) => {
      const data = raw?.data
      if (typeof data === 'string') {
        emit({
          connId,
          type: 'message',
          data,
          encoding: 'text',
          bytes: Buffer.byteLength(data, 'utf8'),
          at: Date.now(),
        })
        return
      }
      const buf = Buffer.from(data as ArrayBuffer)
      emit({
        connId,
        type: 'message',
        data: buf.toString('base64'),
        encoding: 'base64',
        bytes: buf.byteLength,
        at: Date.now(),
      })
    }
    socket.onclose = (ev: any) => {
      setTarget(null)
      emit({
        connId,
        type: 'close',
        code: typeof ev?.code === 'number' ? ev.code : 1006,
        reason: ev?.reason ?? '',
        at: Date.now(),
      })
    }
    socket.onerror = () => {
      emit({ connId, type: 'error', message: '连接出错' })
    }
  } catch (e) {
    emit({ connId, type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}

export default {
  name: '接口调试',
  inject: ['rpc', 'ws', 'storage', 'stream', 'dataTransfer'],
  apply(ctx: any) {
    let data: ApiData | null = null
    let writeChain: Promise<void> = Promise.resolve()
    const inflightHttp = new Map<string, AbortController>()

    const load = async (): Promise<ApiData> => {
      if (data) return data
      data = normalizeData(await ctx.storage.readJson(DATA_FILE, emptyData()))
      return data
    }

    const persist = async (): Promise<void> => {
      const snapshot = data ?? emptyData()
      writeChain = writeChain
        .catch(() => undefined)
        .then(() => ctx.storage.writeJson(DATA_FILE, snapshot))
      await writeChain
    }

    const emitChanged = (metadata?: { id: string; name: string; groupId: string }): void => {
      try {
        ctx.stream.emit('data-changed', { at: Date.now(), metadata })
      } catch {
        // 事件通道不可用不影响数据操作
      }
    }

    registerApiTransfer(ctx, { load, persist, emitChanged, historyLimit: HISTORY_LIMIT })

    // ---------- 数据 RPC ----------

    ctx.rpc.handle('data.get', async () => {
      const current = await load()
      return {
        groups: [...current.groups],
        requests: current.requests.map(stripRequestFileData),
        history: current.history.map((h) => ({
          ...h,
          ...(h.bodyFormFields ? { bodyFormFields: stripFileData(h.bodyFormFields) } : {}),
        })),
      }
    })

    ctx.rpc.handle('group.save', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const current = await load()
      const name = asStr(p.name).trim()
      if (!name) throw new Error('分组名称不能为空')
      const parentId = asStr(p.parentId).trim() || undefined
      const id = asStr(p.id).trim()
      if (parentId && !current.groups.some((g) => g.id === parentId)) {
        throw new Error('父分组不存在')
      }
      const now = Date.now()
      if (id) {
        const target = current.groups.find((g) => g.id === id)
        if (!target) throw new Error('分组不存在')
        if (parentId === id) throw new Error('分组不能作为自己的父分组')
        // 防止把分组挂到自己的子孙下面
        let cursor = parentId
        while (cursor) {
          if (cursor === id) throw new Error('分组不能移动到自己的子分组下')
          cursor = current.groups.find((g) => g.id === cursor)?.parentId
        }
        target.name = name
        target.parentId = parentId
        target.updatedAt = now
        delete (target as any).parentId
        if (parentId) target.parentId = parentId
      } else {
        current.groups.push({
          id: randomUUID(),
          name,
          ...(parentId ? { parentId } : {}),
          createdAt: now,
          updatedAt: now,
        })
      }
      await persist()
      emitChanged()
      return [...current.groups]
    })

    ctx.rpc.handle('group.delete', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const id = asStr(p.id).trim()
      const deleteRequests = p.deleteRequests === true
      const current = await load()
      const target = current.groups.find((g) => g.id === id)
      if (!target) throw new Error('分组不存在')
      // 收集整棵子树
      const subtree = new Set<string>([id])
      let grew = true
      while (grew) {
        grew = false
        for (const g of current.groups) {
          if (g.parentId && subtree.has(g.parentId) && !subtree.has(g.id)) {
            subtree.add(g.id)
            grew = true
          }
        }
      }
      if (deleteRequests) {
        current.requests = current.requests.filter(
          (r) => !r.groupId || !subtree.has(r.groupId)
        )
      } else {
        // 子孙分组与组内请求整体上移一级
        current.requests = current.requests.map((r) =>
          r.groupId && subtree.has(r.groupId)
            ? { ...r, groupId: target.parentId, updatedAt: Date.now() }
            : r
        )
        current.groups = current.groups
          .filter((g) => g.id !== id)
          .map((g) =>
            g.parentId && subtree.has(g.parentId)
              ? { ...g, parentId: target.parentId, updatedAt: Date.now() }
              : g
          )
        // 清掉空 parentId 字段
        current.groups = current.groups.map((g) => {
          if (g.parentId !== undefined) return g
          const { parentId: _drop, ...rest } = g
          return rest
        })
      }
      if (deleteRequests) {
        current.groups = current.groups.filter((g) => !subtree.has(g.id))
      }
      await persist()
      emitChanged()
      return { groups: current.groups, requests: current.requests }
    })

    // 侧栏只改元数据，不能用列表里的旧快照覆盖正在编辑的正文或请求头。
    ctx.rpc.handle('request.edit', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const current = await load()
      const target = current.requests.find((r) => r.id === p.id)
      if (!target) throw new Error('请求不存在')
      const groupId = asStr(p.groupId).trim()
      if (groupId && !current.groups.some((g) => g.id === groupId)) throw new Error('分组不存在')
      const name = asStr(p.name).trim()
      if (target.name === name && (target.groupId ?? '') === groupId) return current.requests
      target.name = name
      if (groupId) target.groupId = groupId
      else delete target.groupId
      target.updatedAt = Date.now()
      await persist()
      emitChanged({ id: target.id, name, groupId })
      return current.requests
    })

    ctx.rpc.handle('request.save', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const input = asObj(p.request) ?? p
      const current = await load()
      const now = Date.now()
      const id = asStr(input.id).trim()
      const method = (asStr(input.method) || 'GET').toUpperCase()
      const protocol = input.protocol === 'ws' ? 'ws' : 'http'
      const fields: Partial<ApiRequestEntry> = {
        ...(typeof input.name === 'string' ? { name: input.name.trim() } : {}),
        method: protocol === 'ws' ? 'WS' : method,
        url: asStr(input.url).trim(),
        headers: Array.isArray(input.headers) ? (input.headers as ApiHeaderPair[]) : [],
        body: asStr(input.body),
        bodyType: (['none', 'raw', 'x-www-form-urlencoded', 'form-data'] as const).includes(
          input.bodyType
        )
          ? input.bodyType
          : 'raw',
        bodyUrlencoded: Array.isArray(input.bodyUrlencoded)
          ? (input.bodyUrlencoded as ApiHeaderPair[])
          : [],
        bodyFormFields: Array.isArray(input.bodyFormFields)
          ? stripFileData(input.bodyFormFields as ApiFormField[])
          : [],
        protocol,
        ...(Array.isArray(input.subprotocols)
          ? { subprotocols: input.subprotocols.map((x: unknown) => String(x)) }
          : {}),
        ...(typeof input.rejectUnauthorized === 'boolean'
          ? { rejectUnauthorized: input.rejectUnauthorized }
          : {}),
      }
      const groupId = asStr(input.groupId).trim() || undefined
      if (groupId && !current.groups.some((g) => g.id === groupId)) {
        delete fields.groupId
      } else if (groupId) {
        fields.groupId = groupId
      }
      let saved: ApiRequestEntry
      if (id) {
        const target = current.requests.find((r) => r.id === id)
        if (!target) throw new Error('请求不存在')
        saved = target
        const previousGroup = target.groupId
        Object.assign(target, fields, { updatedAt: now })
        // 普通保存不碰归属：只有显式传了 groupId（或传空表示移出分组）才改
        if ('groupId' in input) {
          if (groupId) target.groupId = groupId
          else delete target.groupId
        } else if (previousGroup && !current.groups.some((g) => g.id === previousGroup)) {
          delete target.groupId
        }
      } else {
        const created: ApiRequestEntry = {
          id: randomUUID(),
          name: fields.name ?? '',
          method: fields.method ?? 'GET',
          url: fields.url ?? '',
          headers: fields.headers ?? [],
          body: fields.body ?? '',
          ...(fields.bodyType ? { bodyType: fields.bodyType } : {}),
          ...(fields.bodyUrlencoded ? { bodyUrlencoded: fields.bodyUrlencoded } : {}),
          ...(fields.bodyFormFields ? { bodyFormFields: fields.bodyFormFields } : {}),
          ...(fields.protocol ? { protocol: fields.protocol } : {}),
          ...(fields.subprotocols ? { subprotocols: fields.subprotocols } : {}),
          ...(fields.rejectUnauthorized !== undefined
            ? { rejectUnauthorized: fields.rejectUnauthorized }
            : {}),
          ...(groupId ? { groupId } : {}),
          createdAt: now,
          updatedAt: now,
        }
        current.requests.push(created)
        saved = created
      }
      await persist()
      emitChanged()
      return p.returnSaved ? saved : current.requests
    })

    ctx.rpc.handle('request.delete', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const id = asStr(p.id).trim()
      const current = await load()
      current.requests = current.requests.filter((r) => r.id !== id)
      await persist()
      emitChanged()
      return current.requests
    })

    ctx.rpc.handle('history.add', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const entry = asObj(p.entry)
      if (!entry) throw new Error('缺少历史记录')
      const current = await load()
      const record: ApiHistoryEntry = {
        id: asStr(entry.id) || randomUUID(),
        method: asStr(entry.method) || 'GET',
        url: asStr(entry.url),
        headers: Array.isArray(entry.headers) ? (entry.headers as ApiHeaderPair[]) : [],
        body: asStr(entry.body),
        bodyType: entry.bodyType,
        bodyUrlencoded: Array.isArray(entry.bodyUrlencoded)
          ? (entry.bodyUrlencoded as ApiHeaderPair[])
          : [],
        bodyFormFields: Array.isArray(entry.bodyFormFields)
          ? stripFileData(entry.bodyFormFields as ApiFormField[])
          : [],
        status: typeof entry.status === 'number' ? entry.status : 0,
        statusText: asStr(entry.statusText),
        timeMs: typeof entry.timeMs === 'number' ? entry.timeMs : 0,
        at: typeof entry.at === 'number' ? entry.at : Date.now(),
      }
      current.history = [record, ...current.history].slice(0, HISTORY_LIMIT)
      await persist()
      emitChanged()
      return current.history
    })

    ctx.rpc.handle('history.delete', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const id = asStr(p.id).trim()
      const current = await load()
      current.history = current.history.filter((h) => h.id !== id)
      await persist()
      emitChanged()
      return current.history
    })

    ctx.rpc.handle('history.clear', async () => {
      const current = await load()
      current.history = []
      await persist()
      emitChanged()
      return []
    })

    ctx.rpc.handle('arrange', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const current = await load()
      const groups = Array.isArray(p.groups) ? p.groups : []
      const requests = Array.isArray(p.requests) ? p.requests : []
      const groupOrder = new Map<string, number>()
      groups.forEach((g: any, i: number) => {
        if (g?.id) groupOrder.set(String(g.id), i)
      })
      const byId = new Map(current.groups.map((g) => [g.id, g]))
      for (const g of groups as Array<{ id?: string; parentId?: string }>) {
        const target = g?.id ? byId.get(String(g.id)) : undefined
        if (!target) continue
        if (g.parentId) target.parentId = String(g.parentId)
        else delete target.parentId
      }
      current.groups.sort((a, b) => {
        const ai = groupOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER
        const bi = groupOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER
        return ai - bi
      })
      const reqOrder = new Map<string, number>()
      requests.forEach((r: any, i: number) => {
        if (r?.id) reqOrder.set(String(r.id), i)
      })
      const reqById = new Map(current.requests.map((r) => [r.id, r]))
      for (const r of requests as Array<{ id?: string; groupId?: string }>) {
        const target = r?.id ? reqById.get(String(r.id)) : undefined
        if (!target) continue
        if (r.groupId) target.groupId = String(r.groupId)
        else delete target.groupId
      }
      current.requests.sort((a, b) => {
        const ai = reqOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER
        const bi = reqOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER
        return ai - bi
      })
      await persist()
      emitChanged()
      return { groups: current.groups, requests: current.requests }
    })

    // ---------- HTTP 发送 / 取消 ----------

    ctx.rpc.handle(
      'http.send',
      async (payload: unknown, call?: { signal?: AbortSignal }) => {
        const p = asObj(payload) ?? {}
        const sendId = asStr(p.sendId)
        const request = asObj(p.request) as ApiHttpRequest | null
        if (!request) throw new Error('缺少请求参数')
        const controller = new AbortController()
        if (sendId) inflightHttp.set(sendId, controller)
        const onCallAbort = (): void => controller.abort()
        if (call?.signal) {
          if (call.signal.aborted) controller.abort()
          else call.signal.addEventListener('abort', onCallAbort, { once: true })
        }
        try {
          return await executeHttp(request, controller.signal)
        } finally {
          if (sendId) inflightHttp.delete(sendId)
          if (call?.signal) call.signal.removeEventListener('abort', onCallAbort)
        }
      },
      { timeoutMs: 0 }
    )

    ctx.rpc.handle('http.abort', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const sendId = asStr(p.sendId)
      const controller = sendId ? inflightHttp.get(sendId) : undefined
      if (controller) {
        controller.abort()
        inflightHttp.delete(sendId)
      }
      return { ok: true }
    })

    // ---------- OpenAPI 导入 ----------

    ctx.rpc.handle('openapi.fetch', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const url = asStr(p.url).trim()
      if (!url) throw new Error('请填写规格地址')
      const res = await executeHttp({ method: 'GET', url })
      if (res.error) throw new Error(res.error)
      if (!res.ok) throw new Error(`获取规格失败：HTTP ${res.status} ${res.statusText}`)
      return { text: res.body }
    })

    ctx.rpc.handle('openapi.import', async (payload: unknown) => {
      const p = asObj(payload) ?? {}
      const groupNames: string[] = Array.isArray(p.groups)
        ? p.groups.map((x: unknown) => asStr(x).trim()).filter(Boolean)
        : []
      const entries: any[] = Array.isArray(p.entries) ? p.entries : []
      if (!entries.length) throw new Error('没有可导入的接口')
      const current = await load()
      const now = Date.now()
      const groupIdByName = new Map<string, string>()
      for (const name of groupNames) {
        const existing = current.groups.find((g) => !g.parentId && g.name === name)
        if (existing) {
          groupIdByName.set(name, existing.id)
          continue
        }
        const group: ApiGroup = {
          id: randomUUID(),
          name,
          createdAt: now,
          updatedAt: now,
        }
        current.groups.push(group)
        groupIdByName.set(name, group.id)
      }
      let created = 0
      for (const raw of entries) {
        const e = asObj(raw)
        if (!e) continue
        const groupId = asStr(e.group).trim()
          ? groupIdByName.get(asStr(e.group).trim())
          : undefined
        const request: ApiRequestEntry = {
          id: randomUUID(),
          name: asStr(e.name).trim() || `${asStr(e.method) || 'GET'} ${asStr(e.url)}`,
          method: (asStr(e.method) || 'GET').toUpperCase(),
          url: asStr(e.url).trim(),
          headers: Array.isArray(e.headers) ? (e.headers as ApiHeaderPair[]) : [],
          body: asStr(e.body),
          bodyType: (['none', 'raw', 'x-www-form-urlencoded', 'form-data'] as const).includes(
            e.bodyType
          )
            ? e.bodyType
            : 'raw',
          bodyUrlencoded: Array.isArray(e.bodyUrlencoded)
            ? (e.bodyUrlencoded as ApiHeaderPair[])
            : [],
          bodyFormFields: Array.isArray(e.bodyFormFields)
            ? (e.bodyFormFields as ApiFormField[])
            : [],
          ...(groupId ? { groupId } : {}),
          createdAt: now,
          updatedAt: now,
        }
        current.requests.push(request)
        created += 1
      }
      await persist()
      emitChanged()
      return { groups: current.groups, requests: current.requests, created }
    })

    // ---------- WebSocket 调试中继（插件级 WS 端点） ----------

    ctx.ws.handle((conn: any, reqInfo: any) => {
      const connId = asStr(reqInfo?.query?.connId).trim() || randomUUID()
      let target: TargetSocket | null = null
      const emit = (event: WsEvent): void => {
        try {
          conn.send(JSON.stringify(event))
        } catch {
          // 连接已关
        }
      }

      const closeTarget = (code = 1000, reason = ''): void => {
        const socket = target
        if (!socket) return
        try {
          if (socket.readyState === 0) {
            target = null
            emit({ connId, type: 'close', code, reason, at: Date.now() })
            return
          }
          socket.close(code, reason)
        } catch {
          target = null
        }
      }

      conn.onMessage((raw: string | Uint8Array) => {
        if (typeof raw !== 'string') return
        let message: WsRelayClientMessage
        try {
          message = JSON.parse(raw) as WsRelayClientMessage
        } catch {
          return
        }
        if (message.type === 'connect') {
          if (target) return
          void connectTarget(emit, connId, message.options ?? { url: '' }, (socket) => {
            target = socket
          })
          return
        }
        if (message.type === 'send') {
          const socket = target
          if (!socket || socket.readyState !== 1) {
            emit({ connId, type: 'error', message: '连接尚未就绪' })
            return
          }
          try {
            if (message.encoding === 'base64') {
              socket.send(new Uint8Array(Buffer.from(message.data, 'base64')))
            } else {
              socket.send(message.data)
            }
          } catch (e) {
            emit({
              connId,
              type: 'error',
              message: e instanceof Error ? e.message : String(e),
            })
          }
          return
        }
        if (message.type === 'close') closeTarget(message.code, message.reason)
      })

      const cleanup = (): void => {
        const socket = target
        target = null
        if (!socket) return
        try {
          socket.close()
        } catch {
          // 已经关了
        }
      }
      conn.onClose(cleanup)
      return cleanup
    })

    return () => {
      for (const controller of inflightHttp.values()) {
        try {
          controller.abort()
        } catch {
          // 忽略
        }
      }
      inflightHttp.clear()
    }
  },
}
