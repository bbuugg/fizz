/** SSH 主机的 CPU 与内存折线共用时间轴和固定的 0–100% 纵轴。 */
export function monitorTrend(
  solid: (number | undefined)[],
  dashed: (number | undefined)[],
  height: number
) {
  const intervals = Math.max(solid.length, dashed.length, 2) - 1

  function path(values: (number | undefined)[]): string {
    const commands: string[] = []
    for (const [index, value] of values.entries()) {
      if (value == null) continue
      // 缺测处断线，保留时间位置。上下各留 1px，避免空闲和满载时裁掉半根线。
      const command = values[index - 1] == null ? 'M' : 'L'
      const x = (index / intervals) * 100
      const y = height - 1 - (Math.min(Math.max(value, 0), 100) / 100) * (height - 2)
      // 单个实时点没有前一帧可连，在最右端画短横线标出当前值。
      if (command === 'M' && index === values.length - 1) {
        commands.push(`M92.00,${y.toFixed(2)} L100.00,${y.toFixed(2)}`)
      } else {
        commands.push(`${command}${x.toFixed(2)},${y.toFixed(2)}`)
      }
    }
    return commands.join(' ')
  }

  return { solidPath: path(solid), dashedPath: path(dashed) }
}
