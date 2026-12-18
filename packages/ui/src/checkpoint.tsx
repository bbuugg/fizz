/** Adapted from AI Elements Checkpoint, Copyright 2023 Vercel, Inc.
 * Apache-2.0 (https://www.apache.org/licenses/LICENSE-2.0). Uses Fizz's shadcn button and a decorative rule. */
import type { ComponentProps } from 'react'
import { BookmarkIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from './button'

export function Checkpoint({ className, children, ...props }: ComponentProps<'div'>) {
  return (
    <div data-slot="checkpoint" className={cn('flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground', className)} {...props}>
      {children}
      <div aria-hidden="true" className="h-px min-w-3 flex-1 bg-border" />
    </div>
  )
}

export function CheckpointIcon({ className, ...props }: ComponentProps<typeof BookmarkIcon>) {
  return <BookmarkIcon aria-hidden="true" className={cn('size-3.5 shrink-0', className)} {...props} />
}

export function CheckpointTrigger(props: ComponentProps<typeof Button>) {
  return <Button type="button" variant="ghost" size="sm" {...props} />
}
