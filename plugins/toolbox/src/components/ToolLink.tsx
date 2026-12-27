import { createContext, useContext, type ComponentProps } from 'react'
export const OpenToolContext = createContext<(id: string) => void>(() => {})
/** 仅接受目录内的工具路径；不创建路由，不改宿主地址栏。 */
export function Link({ to, children, ...props }: Omit<ComponentProps<'button'>, 'type'> & { to: string }) {
  const open = useContext(OpenToolContext)
  return <button type="button" {...props} onClick={event => { props.onClick?.(event); if (!event.defaultPrevented && to.startsWith('/tools/')) open(to.slice('/tools/'.length)) }}>{children}</button>
}
