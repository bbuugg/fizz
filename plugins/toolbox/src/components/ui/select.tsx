import { SelectContent as HostSelectContent } from '@fizz/plugin-sdk/components/select'
import type { ComponentProps } from 'react'
import { cn } from '@fizz/plugin-sdk/utils'
// 显式转发导出：IIFE 对外部模块的 export * 会退化成宿主不支持的 require()。
export {
  Select, SelectGroup, SelectItem, SelectLabel, SelectScrollDownButton,
  SelectScrollUpButton, SelectSeparator, SelectTrigger, SelectValue,
  selectTriggerVariants, SELECT_CONTENT_CLASS, SELECT_LIST_SCROLL_CLASS,
} from '@fizz/plugin-sdk/components/select'
/** Radix 的 position 在宿主 Base UI 中无对应参数；定位交由公共组件。 */
export function SelectContent({ className, position: _position, ...props }: Omit<ComponentProps<typeof HostSelectContent>, 'className'> & { position?: string; className?: string }) {
  return <HostSelectContent {...props} className={cn('fizz-toolbox-portal', className)} />
}
