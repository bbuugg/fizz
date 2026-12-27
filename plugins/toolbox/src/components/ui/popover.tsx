import { PopoverContent as HostPopoverContent } from '@fizz/plugin-sdk/components/popover'
import type { ComponentProps } from 'react'
import { cn } from '@fizz/plugin-sdk/utils'
export {
  Popover, PopoverAnchor, PopoverDescription, PopoverHeader,
  PopoverPanelHeader, PopoverTitle, PopoverTrigger,
} from '@fizz/plugin-sdk/components/popover'
export function PopoverContent({ className, ...props }: Omit<ComponentProps<typeof HostPopoverContent>, 'className'> & { className?: string }) {
  return <HostPopoverContent {...props} className={cn('fizz-toolbox-portal', className)} />
}
