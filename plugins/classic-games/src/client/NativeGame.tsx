import { useEffect, useRef, useState } from 'react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle
} from '@fizz/ui/alert-dialog'
import { createGameEnvironment } from '../games/runtime'
import { loadGame } from '../games/registry'
import type { MessageKey } from './messages'

interface Confirmation { message: string; resolve(value: boolean): void }

export function NativeGame({ id, name, error, tr }: {
  id: string
  name: string
  error(message: string): void
  tr(key: MessageKey): string
}) {
  const container = useRef<HTMLDivElement>(null)
  const callbacks = useRef({ error, tr })
  callbacks.current = { error, tr }
  const [failed, setFailed] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const pending = useRef<Confirmation | null>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)

  function settle(value: boolean) {
    const request = pending.current
    pending.current = null
    setConfirmation(null)
    request?.resolve(value)
  }

  useEffect(() => {
    const host = container.current
    if (!host) return
    let disposed = false
    setFailed(false)
    setConfirmation(null)
    const environment = createGameEnvironment(host, {
      error: message => callbacks.current.error(message),
      confirm: message => new Promise<boolean>(resolve => {
        if (disposed || pending.current) { resolve(false); return }
        const request = { message, resolve }
        pending.current = request
        setConfirmation(request)
      })
    })
    void loadGame(id).then(game => {
      if (disposed) return
      game.default(environment)
      if (!environment.document.hidden) environment.document.body.focus({ preventScroll: true })
    }).catch(() => {
      if (disposed) return
      environment.dispose()
      setFailed(true)
      callbacks.current.error(callbacks.current.tr('游戏加载失败'))
    })
    return () => {
      disposed = true
      pending.current?.resolve(false)
      pending.current = null
      environment.dispose()
    }
  }, [id])

  return <>
    <div ref={container} className="cg-native-host" tabIndex={0} aria-label={name} />
    {failed && <div role="alert" className="cg-game-error">{tr('游戏加载失败')}</div>}
    <AlertDialog open={confirmation !== null} onOpenChange={open => { if (!open) settle(false) }}>
      <AlertDialogContent className="sm:max-w-md" initialFocus={cancelButton}>
        <AlertDialogHeader>
          <AlertDialogTitle>{tr('确认操作')}</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-wrap">{confirmation?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelButton} onClick={() => settle(false)}>{tr('取消')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => settle(true)}>{tr('确认')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>
}
