/**
 * 消息折叠状态的短期记忆。
 *
 * 消息流结束时临时消息 id 会被服务端 id 替换，单个消息子树随之重挂。用会话内稳定的折叠键
 * 保留用户刚才的手动开合选择；切换会话时 Provider 会一起重置。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

interface FoldValue { open: boolean; collapseKey?: string }

interface MessageFoldStateStore {
  get: (key: string) => FoldValue | undefined
  set: (key: string, value: FoldValue) => void
}

const MessageFoldStateContext = createContext<MessageFoldStateStore | null>(null)
const MAX_REMEMBERED_FOLDS = 2_000

export function MessageFoldStateProvider({ children }: { children: ReactNode }) {
  const valuesRef = useRef(new Map<string, FoldValue>())
  const store = useMemo<MessageFoldStateStore>(() => ({
    get: (key) => valuesRef.current.get(key),
    set: (key, value) => {
      const values = valuesRef.current
      values.delete(key)
      values.set(key, value)
      while (values.size > MAX_REMEMBERED_FOLDS) {
        const oldest = values.keys().next().value
        if (oldest === undefined) break
        values.delete(oldest)
      }
    },
  }), [])

  return (
    <MessageFoldStateContext.Provider value={store}>
      {children}
    </MessageFoldStateContext.Provider>
  )
}

/** 默认值只在首次挂载时使用；之后的自动折叠 / 手动操作都写入会话内记忆。 */
export function useMessageFoldOpen(
  key: string | undefined,
  initialOpen: boolean,
  collapseKey?: string
): [boolean, (open: boolean) => void] {
  const store = useContext(MessageFoldStateContext)
  const [open, setLocalOpen] = useState(() =>
    restoreFold(key && store ? store.get(key) : undefined, initialOpen, collapseKey)
  )
  const previousKey = useRef(key)
  useEffect(() => {
    if (previousKey.current === key) return
    previousKey.current = key
    setLocalOpen(restoreFold(key && store ? store.get(key) : undefined, initialOpen, collapseKey))
  }, [key, initialOpen, store, collapseKey])
  useEffect(() => {
    if (key) store?.set(key, { open, collapseKey })
  }, [key, store, open, collapseKey])
  const setOpen = useCallback((next: boolean) => {
    setLocalOpen(next)
    if (key) store?.set(key, { open: next, collapseKey })
  }, [key, store, collapseKey])
  return [open, setOpen]
}

/** 跨过自动折叠边界后重新挂载也要收起；完成后手动重开则仍然保留。 */
export function restoreFold(value: FoldValue | undefined, initialOpen: boolean, collapseKey?: string): boolean {
  if (collapseKey && value?.collapseKey !== collapseKey) return false
  return value?.open ?? initialOpen
}
