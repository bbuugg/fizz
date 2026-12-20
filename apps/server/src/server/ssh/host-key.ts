/**
 * SSH 主机密钥指纹的纯函数（TOFU 用）。
 *
 * 这里不碰任何服务端状态、不发事件、不读盘 —— 只把 ssh2 给的原始 host key Buffer
 * 转成「展示用的指纹 / 算法」和「归一化的网络身份」，便于单测与复用。
 *
 * ⚠️ 指纹只用于**展示与存储比对**：权威比对在 `connect.ts` 里用原始 key 现算的指纹做，
 * 绝不拿对话框传回的字符串当真源。
 */
import { createHash } from 'node:crypto'

/** 归一化的 host:port 身份：默认端口 22、hostname 小写去空格（SSH 主机名大小写不敏感） */
export function hostIdentity(host: string, port: number | undefined): string {
  const h = (host ?? '').trim().toLowerCase()
  const p = typeof port === 'number' && Number.isFinite(port) && port > 0 && port <= 65535 ? port : 22
  return `${h}:${p}`
}

/**
 * 算 SSH 主机密钥指纹，格式对齐 OpenSSH：`SHA256:<base64 无填充>`。
 *
 * ssh2 在未设 `hostHash` 时把**原始公钥 blob**（SSH wire 格式）作为 Buffer 传给
 * `hostVerifier`；对这份 blob 做 SHA256 就是 `ssh-keygen -lf` 的标准输出。
 */
export function fingerprintOfKey(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
}

/** 别名：直接把 key Buffer 格式化成可展示指纹（语义同 `fingerprintOfKey`） */
export function formatFingerprint(key: Buffer): string {
  return fingerprintOfKey(key)
}

/**
 * 从公钥 blob 解析算法名（首条 SSH string = 4 字节大端长度 + ASCII）。
 *
 * 解析不出来（Blob 过短 / 长度越界 / 非 ASCII）时返回 `'unknown'` —— 只影响展示，
 * 不参与信任判定（判定只看指纹）。
 */
export function algorithmOfKey(key: Buffer): string {
  try {
    if (key.length < 4) return 'unknown'
    const len = key.readUInt32BE(0)
    if (len <= 0 || len > 64 || 4 + len > key.length) return 'unknown'
    const name = key.subarray(4, 4 + len).toString('ascii')
    return /^[A-Za-z0-9._@-]+$/.test(name) ? name : 'unknown'
  } catch {
    return 'unknown'
  }
}
