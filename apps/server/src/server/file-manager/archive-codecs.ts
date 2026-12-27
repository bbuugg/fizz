/** gzip 用 Node 流；xz / bzip2 是可选系统编解码器，不引原生 Node 扩展。 */
import { spawn } from 'node:child_process'
import { type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import type { FmArchiveFormat } from '@fizz/contracts/agent-api'
import type { ArchiveContext } from './archive-paths'

export async function withArchiveCodec<T>(input: Readable, format: FmArchiveFormat, decode: boolean,
  consume: (stream: Readable) => Promise<T>, context: ArchiveContext = {}): Promise<T> {
  const { signal, log } = context
  signal?.throwIfAborted()
  if (format === 'zip' || format === 'tar') return consume(input)
  if (format.endsWith('gz')) {
    const codec = decode ? createGunzip() : createGzip()
    const work = [pipeline(input, codec, { signal }), consume(codec)] as const
    try { return (await Promise.all(work))[1] } catch (err) {
      input.destroy(); codec.destroy()
      await Promise.allSettled(work)
      throw err
    }
  }
  const command = format.endsWith('xz') ? 'xz' : 'bzip2'
  if (!decode && command === 'bzip2') throw new Error('不支持 bzip2 压缩，请使用 tar.gz 或 tar.xz')
  const args = [...(command === 'xz' ? ['--threads=1', '--memlimit=256MiB'] : []), decode ? '-dc' : '-c']
  log?.(`${command} ${args.join(' ')}`)
  const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-2048) })
  let spawnError: Error | undefined
  const exited = new Promise<void>((resolve, reject) => {
    child.on('error', (err: NodeJS.ErrnoException) => {
      spawnError = err.code === 'ENOENT' ? new Error(`服务端未安装 ${command}，请安装后重试或改用 ZIP / TAR / GZIP`) : err
    })
    child.once('close', code => spawnError ? reject(spawnError) : code === 0 ? resolve() : reject(new Error(`${command} 失败：${stderr || code}`)))
  })
  const abort = () => { child.kill() }
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  const work = [pipeline(input, child.stdin, { signal }), consume(child.stdout), exited] as const
  try {
    const result = await Promise.all(work)
    signal?.throwIfAborted()
    return result[1]
  } catch (err) {
    input.destroy(); child.stdin.destroy(); child.stdout.destroy(); child.kill()
    await Promise.allSettled(work)
    signal?.throwIfAborted()
    // 缺命令或编解码器先退出引起的 EPIPE，优先给出进程错误；不让清理时 SIGTERM 掩盖写盘/限额错误。
    if (spawnError) throw spawnError
    if ((err as NodeJS.ErrnoException)?.code === 'EPIPE') await exited
    throw err
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}
