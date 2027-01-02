export type Tags = { title?: string; artist?: string; album?: string; sampleRate?: number; channels?: number; bits?: number }

// 仅解析文件头，跳过封面和未知帧；截断或不支持的标签不影响播放。
export function readTags(bytes: Uint8Array): Tags {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const id = (at: number, count = 4) => String.fromCharCode(...bytes.subarray(at, at + count))
  const tags: Tags = {}
  if (id(0) === 'RIFF' && id(8) === 'WAVE') {
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = view.getUint32(at + 4, true)
      if (at + 8 + size > bytes.length) break
      if (id(at) === 'fmt ' && size >= 16) {
        tags.channels = view.getUint16(at + 10, true)
        tags.sampleRate = view.getUint32(at + 12, true)
        tags.bits = view.getUint16(at + 22, true)
        break
      }
      at += 8 + size + (size % 2)
    }
  } else if (id(0) === 'fLaC' && bytes.length >= 42 && (bytes[4] & 127) === 0) {
    const info = view.getUint32(18)
    tags.sampleRate = info >>> 12
    tags.channels = ((info >>> 9) & 7) + 1
    tags.bits = ((info >>> 4) & 31) + 1
  } else if (id(0, 3) === 'ID3' && bytes.length >= 10 && [3, 4].includes(bytes[3]) && !(bytes[5] & 0xc0)) {
    const syncSize = (at: number) => bytes.subarray(at, at + 4).reduce((n, b) => n * 128 + (b & 127), 0)
    const end = Math.min(bytes.length, 10 + syncSize(6))
    for (let at = 10; at + 10 <= end;) {
      const frame = id(at)
      const size = bytes[3] === 4 ? syncSize(at + 4) : view.getUint32(at + 4)
      if (!size || at + 10 + size > end) break
      const key = frame === 'TIT2' ? 'title' : frame === 'TPE1' ? 'artist' : frame === 'TALB' ? 'album' : null
      if (key && !bytes[at + 9] && size <= 4096) {
        const data = bytes.subarray(at + 11, at + 10 + size)
        const encoding = ['latin1', data[0] === 254 ? 'utf-16be' : 'utf-16le', 'utf-16be', 'utf-8'][bytes[at + 10]]
        if (encoding) tags[key] = new TextDecoder(encoding).decode(data).split('\0')[0].trim().slice(0, 256)
      }
      at += 10 + size
    }
  }
  return tags
}

export async function inspect(url: string, signal: AbortSignal) {
  // 仅对宿主或本插件生成的 Blob URL 读取前 256 KiB，不额外解码整段 PCM。
  const response = await fetch(url, { headers: { Range: 'bytes=0-262143' }, signal })
  if (!response.ok) throw new Error('Blob unavailable')
  const total = response.headers.get('Content-Range')?.split('/')[1] ?? response.headers.get('Content-Length')
  if (response.status !== 206 && (!total || Number(total) > 262144)) {
    await response.body?.cancel()
    return { size: Number(total), tags: {} as Tags }
  }
  return { size: Number(total), tags: readTags(new Uint8Array(await response.arrayBuffer())) }
}
