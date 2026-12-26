import React, { useEffect, useId, useRef, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { FolderOpen, Play, Video } from 'lucide-react'
import { VideoPlayer } from './VideoPlayer'
import { detectFormat, localSource, networkSource, type FormatChoice, type VideoSource } from '../shared/source'
export { messages } from '../locales'

type Selection = { kind: 'network'; source: VideoSource } | { kind: 'file'; file: File }

function PlayerSurface({ ctx }: { ctx: PluginClientRenderContext }) {
  const tr = ctx.i18n.t
  const path = typeof ctx.params?.path === 'string' ? ctx.params.path : ''
  const fileUrl = typeof ctx.params?.fileUrl === 'string' ? ctx.params.fileUrl : ''
  const embedded = Boolean(path || fileUrl)
  const [url, setUrl] = useState('')
  const [choice, setChoice] = useState<FormatChoice>('auto')
  const [flvMode, setFlvMode] = useState('live')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [source, setSource] = useState<VideoSource | null>(null)
  const [sourceError, setSourceError] = useState('')
  const [inputError, setInputError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const urlId = useId()
  const formatId = useId()
  const modeId = useId()
  const hintId = useId()
  const errorId = useId()

  useEffect(() => {
    let ownedUrl: string | undefined
    setSource(null)
    setSourceError('')
    try {
      if (embedded) {
        // 文件读取、鉴权和宿主 Blob 的生命周期属于宿主；禁止按文件管理器/SFTP 绝对路径重读工作区。
        setSource(localSource(fileUrl, path))
      } else if (selection?.kind === 'network') {
        setSource(selection.source)
      } else if (selection?.kind === 'file') {
        ownedUrl = URL.createObjectURL(selection.file)
        setSource(localSource(ownedUrl, selection.file.name))
      }
    } catch (err) {
      setSourceError(err instanceof Error && err.message === 'localHls' ? 'localHls' : 'invalidFile')
    }
    return () => { if (ownedUrl) URL.revokeObjectURL(ownedUrl) }
  }, [embedded, fileUrl, path, selection])

  const error = inputError || sourceError
  return <div className="flex h-full min-h-0 flex-col gap-3 p-3">
    {!embedded && <>
      <h2 className="flex items-center gap-2 text-base font-medium"><Video className="size-5" aria-hidden="true" />{tr('title')}</h2>
      <p id={hintId} className="text-sm text-muted-foreground">{tr('hint')}</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault()
        try {
          const next = networkSource(url, choice, flvMode === 'live')
          if (globalThis.location?.protocol === 'https:' && next.url.startsWith('http:')) {
            setInputError('mixedContent')
            return
          }
          setInputError('')
          setSelection({ kind: 'network', source: next })
        } catch { setInputError('invalidUrl') }
      }}>
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <label htmlFor={urlId} className="text-sm">{tr('url')}</label>
          <Input id={urlId} variant="muted" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/live.m3u8" autoComplete="off" spellCheck={false} aria-describedby={`${hintId}${inputError ? ` ${errorId}` : ''}`} aria-invalid={inputError ? true : undefined} />
        </div>
        <div className="space-y-1">
          <label htmlFor={formatId} className="text-sm">{tr('format')}</label>
          <Select value={choice} onValueChange={(value) => setChoice(value as FormatChoice)}>
            <SelectTrigger id={formatId} variant="muted" className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{tr('auto')}</SelectItem>
              <SelectItem value="hls">HLS</SelectItem>
              <SelectItem value="flv">HTTP-FLV</SelectItem>
              <SelectItem value="native">{tr('native')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {(choice === 'flv' || (choice === 'auto' && detectFormat(url) === 'flv')) && <div className="space-y-1">
          <label htmlFor={modeId} className="text-sm">{tr('flvMode')}</label>
          <Select value={flvMode} onValueChange={setFlvMode}>
            <SelectTrigger id={modeId} variant="muted" className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="live">{tr('live')}</SelectItem><SelectItem value="vod">{tr('vod')}</SelectItem></SelectContent>
          </Select>
        </div>}
        <Button type="submit"><Play className="size-4" aria-hidden="true" />{tr('open')}</Button>
        <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}><FolderOpen className="size-4" aria-hidden="true" />{tr('chooseFile')}</Button>
        <Input ref={fileRef} type="file" variant="muted" className="hidden" tabIndex={-1} aria-label={tr('chooseFile')} accept="video/*,.flv,.mkv,.mov,.m4v,.avi,.wmv,.mpg,.mpeg,.ogv" onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          if (detectFormat('', file.name) === 'hls') { setInputError('localHls'); return }
          setInputError('')
          setSelection({ kind: 'file', file })
        }} />
      </form>
    </>}
    {error && <p id={errorId} role="alert" className="text-sm text-destructive">{tr(error)}</p>}
    <div className="min-h-0 flex-1">
      {source ? <VideoPlayer source={source} tr={tr} /> : <div className="flex h-full items-center justify-center rounded-md bg-muted p-4 text-center text-sm text-muted-foreground">{tr(error ? 'noSource' : 'empty')}</div>}
    </div>
    {!embedded && <p className="text-xs text-muted-foreground">{tr('limits')}</p>}
  </div>
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  return surfaceId === 'player' ? <PlayerSurface ctx={ctx} /> : null
}
