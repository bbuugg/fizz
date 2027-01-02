export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export const clipName = (path: string) => path.split(/[\\/]/).pop() || ''

export const titleOfFile = (file: File) => file.name.replace(/\.[^.]+$/, '') || file.name

export const formatOf = (name: string) => name.match(/\.([a-z0-9]+)$/i)?.[1].toUpperCase()

export function formatBytes(size?: number): string | null {
  if (!size) return null
  return size < 1048576 ? `${(size / 1024).toFixed(1)} KiB` : `${(size / 1048576).toFixed(2)} MiB`
}

export function formatBitrate(size: number | undefined, duration: number): string | null {
  return size && duration ? `${Math.round(size * 8 / duration / 1000)} kbps` : null
}
