import type { ComponentProps, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Button } from './button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

export function IconTip({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

export type IconButtonProps = Omit<ComponentProps<typeof Button>, 'children' | 'size' | 'aria-label'> & {
  label: string
  icon: LucideIcon
  size?: 'icon-xs' | 'icon-sm' | 'icon' | 'icon-lg'
}

export function IconButton({ label, icon: Icon, size = 'icon-sm', variant = 'ghost', ...props }: IconButtonProps) {
  return (
    <IconTip label={label}>
      <Button type="button" {...props} size={size} variant={variant} aria-label={label}>
        <Icon aria-hidden="true" />
      </Button>
    </IconTip>
  )
}
