/** 设置页共用滚动容器：页面位置随栈帧保存，不进入 URL 或持久化。 */
import { useCallback, useLayoutEffect, useRef } from 'react'

export function useSettingsScroll(page: string | object) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const currentPage = useRef(page)
  const roots = useRef(new Map<string, number>())
  // 栈帧弹出后允许回收，重复打开相同插件也从新的详情顶部开始。
  const children = useRef(new WeakMap<object, number>())
  const rememberScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    const key = currentPage.current
    if (typeof key === 'string') roots.current.set(key, element.scrollTop)
    else children.current.set(key, element.scrollTop)
  }, [])
  useLayoutEffect(() => {
    currentPage.current = page
    const element = scrollRef.current
    if (element) {
      element.scrollTop = (typeof page === 'string' ? roots.current.get(page) : children.current.get(page)) ?? 0
    }
  }, [page])
  return { scrollRef, rememberScroll }
}
