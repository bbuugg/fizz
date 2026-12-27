import { DialogContent as HostDialogContent } from '@fizz/plugin-sdk/components/dialog'
import type { ComponentProps } from 'react'
import { cn } from '@fizz/plugin-sdk/utils'
export {
  Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader,
  DialogOverlay, DialogPortal, DialogTitle, DialogTrigger,
} from '@fizz/plugin-sdk/components/dialog'
export function DialogContent({ className, ...props }: Omit<ComponentProps<typeof HostDialogContent>, 'className'> & { className?: string }) {
  return <HostDialogContent {...props} className={cn('fizz-toolbox-portal', className)} />
}
