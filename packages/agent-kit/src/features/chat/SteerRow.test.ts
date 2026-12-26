/** 防回归：待生效插话保留退回队列的操作入口；状态转换由 queue.test.ts 验证。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
describe('插话取消入口', () => {
  it('待生效的插话可以取消回队列，不把正在转圈的状态当不可操作', () => {
    const text = source('./SteerRow.tsx')
    expect(text).toContain('app.cancelSteer(item.id)')
    expect(text).toContain('取消插话，退回队列')
    expect(text).not.toContain('onClick={() => {}}')
    expect(text).toContain('setBusy(true)')
  })
})
