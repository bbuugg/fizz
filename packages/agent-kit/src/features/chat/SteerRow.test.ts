/** 防止队列转插话缩行/标题抖动，以及只有移除入口、无法退回队列。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
describe('队列与插话行一致', () => {
  it('两类行共享固定行高与正文字号，标题按钮变更也不改变高度', () => {
    for (const file of ['./SteerRow.tsx', './QueuedRow.tsx']) {
      const text = source(file)
      expect(text).toContain('className={PENDING_ROW_CLASS}')
      expect(text).toContain('className={PENDING_TEXT_CLASS}')
    }
    expect(source('./queue-list.ts')).toContain('h-8')
    expect(source('./QueuedMessages.tsx')).toContain('mb-1 flex h-5 items-center')
  })
  it('待生效的插话可以取消回队列，不把正在转圈的状态当不可操作', () => {
    const text = source('./SteerRow.tsx')
    expect(text).toContain('app.cancelSteer(item.id)')
    expect(text).toContain('取消插话，退回队列')
    expect(text).not.toContain('onClick={() => {}}')
    expect(text).toContain('setBusy(true)')
  })
})
