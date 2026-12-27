import GIF from 'gif.js'
import { useCallback, useEffect, useRef } from 'react'
import { releaseGifWorkers } from './worker-pool'
/** 每个工具标签自己的编码器生命周期；不影响其他工具正在执行的任务。 */
export function useGifFactory() {
  const encoders = useRef(new Set<GIF>())
  useEffect(() => () => {
    for (const encoder of encoders.current) { encoder.abort(); releaseGifWorkers(encoder) }
    encoders.current.clear()
  }, [])
  return useCallback((options: Record<string, unknown>) => {
    const encoder = new GIF(options)
    encoders.current.add(encoder)
    let disposed = false
    const cleanup = () => { disposed = true; releaseGifWorkers(encoder); encoders.current.delete(encoder) }
    encoder.on('finished', cleanup)
    encoder.on('abort', cleanup)
    encoder.on('error', cleanup)
    const render = encoder.render.bind(encoder)
    encoder.render = () => {
      if (disposed) throw new Error('已取消')
      try {
        render()
        for (const worker of [...encoder.activeWorkers, ...encoder.freeWorkers]) {
          worker.addEventListener('error', () => encoder.emit('error', new Error('无法启动 GIF 编码 Worker')))
        }
      } catch (error) { cleanup(); throw error }
    }
    return encoder
  }, [])
}
