/** 防回归：文件保存后，同一关键词可连续提交，回车会替代尚未触发的防抖搜索。 */
import { afterEach, expect, it, vi } from 'vitest'
import { scheduleContentSearch } from './content-search-run'

afterEach(() => { vi.useRealTimers() })

it('同一查询每次提交都重新读取，旧请求失效且不重复触发定时搜索', () => {
  vi.useFakeTimers()
  let text = '包含关键词'
  const results: boolean[] = []
  const current: Array<() => boolean> = []
  const search = scheduleContentSearch(isCurrent => {
    current.push(isCurrent)
    results.push(text.includes('关键词'))
  })
  search.submit()
  text = '已修改'
  search.submit()
  expect(results).toEqual([true, false])
  expect(current.map(check => check())).toEqual([false, true])
  vi.advanceTimersByTime(300)
  expect(results).toHaveLength(2)
  search.cancel()
  expect(current[1]!()).toBe(false)
})

it('输入后仍自动搜索，切换范围会取消旧定时器', () => {
  vi.useFakeTimers()
  const run = vi.fn()
  scheduleContentSearch(run).cancel()
  const search = scheduleContentSearch(run)
  vi.advanceTimersByTime(300)
  expect(run).toHaveBeenCalledOnce()
  search.submit()
  expect(run).toHaveBeenCalledTimes(2)
})
