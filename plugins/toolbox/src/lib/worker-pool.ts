/** gif.js 的 abort() 只终止 activeWorkers；空闲池也必须释放。 */
export function releaseGifWorkers(encoder: { activeWorkers: Worker[]; freeWorkers: Worker[] }): void {
  const workers = new Set([...encoder.activeWorkers, ...encoder.freeWorkers])
  encoder.activeWorkers.length = 0
  encoder.freeWorkers.length = 0
  for (const worker of workers) worker.terminate()
}
