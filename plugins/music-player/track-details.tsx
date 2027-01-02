import * as React from 'react'
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from '@fizz/ui'
import { ChevronDown } from 'lucide-react'
import { clock, formatBitrate, formatBytes, formatOf } from './format'
import type { Tags } from './metadata'
import type { Translate } from './messages'

type Detail = [label: string, value: string | number | null | undefined]

function detailRows(props: { path: string; local: boolean; duration: number; size?: number; tags: Tags }, t: Translate): Detail[] {
  const { path, local, duration, size, tags } = props
  return [
    [t('来源'), t(local ? '本机文件' : '文件预览')],
    [t('文件'), path],
    [t('艺术家'), tags.artist],
    [t('专辑'), tags.album],
    [t('格式'), formatOf(path)],
    [t('时长'), duration ? clock(duration) : null],
    [t('大小'), formatBytes(size)],
    [t('平均码率（估算）'), formatBitrate(size, duration)],
    [t('采样率'), tags.sampleRate ? `${tags.sampleRate / 1000} kHz` : null],
    [t('声道'), tags.channels],
    [t('位深'), tags.bits ? `${tags.bits} bit` : null]
  ]
}

export function TrackDetails({ path, local, duration, size, tags, t }: {
  path: string
  local: boolean
  duration: number
  size?: number
  tags: Tags
  t: Translate
}) {
  const [open, setOpen] = React.useState(true)
  const rows = detailRows({ path, local, duration, size, tags }, t)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="border-t pt-3 text-sm">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="fa-details-trigger w-full justify-start gap-2">
          <ChevronDown aria-hidden className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
          {t('音频详情')}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl>{rows.map(([label, value]) => value ? <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div> : null)}</dl>
      </CollapsibleContent>
    </Collapsible>
  )
}
