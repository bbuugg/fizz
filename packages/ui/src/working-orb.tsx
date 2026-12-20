import { ThinkingOrb } from 'thinking-orbs'
import { cn } from 'cn'
import { useEffect, useState } from 'react'

function readPrimaryColor(): string | undefined {
  if (typeof document === 'undefined' || !document.body) return undefined
  const probe = document.createElement('span')
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;color:var(--primary)'
  document.body.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color.startsWith('rgb(') || color.startsWith('rgba(') ? color : undefined
}

/** libraries.dev/orbs 的「处理中」粒子球，搭配可见的状态文字使用。 */
export function WorkingOrb({ className }: { className?: string }) {
  const [color, setColor] = useState<string | undefined>(readPrimaryColor)

  useEffect(() => {
    const update = (): void => setColor(readPrimaryColor())
    update()

    const rootObserver = new MutationObserver(update)
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style']
    })

    // 自定义主题编辑会改写主题样式表，但不会改变 html 上的主题属性。
    const styleObserver = new MutationObserver(update)
    styleObserver.observe(document.head, { childList: true, characterData: true, subtree: true })

    return () => {
      rootObserver.disconnect()
      styleObserver.disconnect()
    }
  }, [])

  return (
    <ThinkingOrb
      aria-hidden="true"
      state="working"
      size={20}
      color={color}
      theme="auto"
      className={cn('pointer-events-none max-w-none shrink-0', className)}
    />
  )
}
