/** 归档动作保留点击时的选择与目录快照，不借用弹窗提交时可能已改变的选择。 */
import { useState } from 'react'
import { fmArchiveBaseName } from '@fizz/contracts/agent-api'
import { CompressDialog, ExtractDialog } from './archive-dialogs'
import type { BrowserEntry } from './browser-types'
import type { FileBrowserController } from './use-file-browser'

export function useBrowserArchives(browser: FileBrowserController, onPickDirectory?: () => Promise<string | null>) {
  const [compression, setCompression] = useState<{ entries: BrowserEntry[]; dir: string } | null>(null)
  const [extraction, setExtraction] = useState<BrowserEntry | null>(null)
  return {
    compress(paths: string[]) {
      const entries = browser.entries.filter(entry => paths.includes(entry.path))
      if (entries.length) setCompression({ entries, dir: browser.path })
    },
    extract: setExtraction,
    dialogs: <>
      {browser.source.compress && <CompressDialog
        open={!!compression} count={compression?.entries.length ?? 0}
        singleFile={compression?.entries.length === 1 && !compression.entries[0].isDir && !compression.entries[0].isLink}
        defaultName={compression?.entries.length === 1 ? `${compression.entries[0].name}.zip` : 'archive.zip'}
        dirPath={compression?.dir ?? browser.path}
        onOpenChange={open => { if (!open) setCompression(null) }}
        onConfirm={name => {
          if (compression) void browser.compress(compression.entries.map(entry => entry.path), browser.source.join(compression.dir, name))
        }}
      />}
      {browser.source.extract && <ExtractDialog
        open={!!extraction} archive={extraction} defaultTarget={extraction ? fmArchiveBaseName(extraction.path) : ''}
        onPickDirectory={onPickDirectory}
        onOpenChange={open => { if (!open) setExtraction(null) }}
        onConfirm={target => { if (extraction) void browser.extract(extraction.path, target) }}
      />}
    </>
  }
}
