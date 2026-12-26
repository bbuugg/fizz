/** 文件树外部拖拽上传：只做同步提取和目标目录计算，不读全局焦点，也不在此上传。 */
export function isUploadFileDrag(data: Pick<DataTransfer, 'types'>): boolean {
  return Array.from(data.types).includes('Files')
}

/** 必须在 drop 回调内同步调用；拖拽数据在事件返回后不可再读取。目录暂不递归上传。 */
export function collectUploadDrop(data: Pick<DataTransfer, 'items' | 'files'>): {
  files: File[]
  directories: number
} {
  const items = Array.from(data.items ?? []).filter((item) => item.kind === 'file')
  if (items.length === 0) return { files: Array.from(data.files ?? []), directories: 0 }
  const files: File[] = []
  let directories = 0
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      directories++
      continue
    }
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  return { files, directories }
}

/** 文件树没有目录导航；空白区域始终属于工作区根目录，不借用当前选中行。 */
export function uploadDropDirectory(entry: { path: string; type: string } | null): string {
  if (!entry) return ''
  if (entry.type === 'dir') return entry.path
  const slash = entry.path.lastIndexOf('/')
  return slash < 0 ? '' : entry.path.slice(0, slash)
}
