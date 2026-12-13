/**
 * 列表重排时每一行的位移（单位是「行」，调用方乘行高）。
 *
 * ## 为什么需要
 *
 * 侧栏归档 / 取消归档 / 置顶之后顺序会变，想让行「滑过去」而不是瞬移，就得知道它从第几行
 * 挪到了第几行。这里**只算索引差、不测量 DOM**：清单再长也只跟可见行有关（见 `VirtualList`
 * 的用法）—— 逐行测量 + 动画行高正是当初侧栏卡顿的来源，别再走回去。
 *
 * 只返回「两次都在、位置确实变了」的条目：新增的行走进场动画，移除的直接消失。
 */
export function reorderShifts(
  previousIds: readonly string[],
  nextIds: readonly string[],
): Map<string, number> {
  const shifts = new Map<string, number>()
  if (!previousIds.length || !nextIds.length) return shifts
  const before = new Map(previousIds.map((id, index) => [id, index]))
  nextIds.forEach((id, index) => {
    const previous = before.get(id)
    if (previous !== undefined && previous !== index) shifts.set(id, previous - index)
  })
  return shifts
}
