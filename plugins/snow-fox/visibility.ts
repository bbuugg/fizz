import * as React from 'react'

const KEY = 'fizz:snow-fox:workbench:v1'
const EVENT = 'fizz:snow-fox:workbench-changed'

/** 工作台内小麦的显隐（默认显示）；桌面挂件由宿主「桌面挂件」开关独立管理。 */
function read(): boolean {
  try { return localStorage.getItem(KEY) !== 'false' }
  catch { return true }
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === KEY) onChange()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(EVENT, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(EVENT, onChange)
  }
}

export function setWorkbenchVisible(visible: boolean): void {
  try { localStorage.setItem(KEY, visible ? 'true' : 'false') }
  catch { /* 存储不可用时按当前窗口临时生效 */ }
  window.dispatchEvent(new Event(EVENT))
}

export function useWorkbenchVisible(): boolean {
  return React.useSyncExternalStore(subscribe, read, () => true)
}
