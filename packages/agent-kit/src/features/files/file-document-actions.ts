/** 文件标签工具栏的纯决策，避免文件 / 工作区 diff / 提交快照混用同一条刷新路径。 */
export function documentReloadTarget(
  diff: { commit?: { hash: string } } | undefined
): 'file' | 'diff' | null {
  return diff ? (diff.commit ? null : 'diff') : 'file'
}

/** 来源声明了定位方法不代表文件在本机：SSH 工作区必须由下载接位。 */
export function fileTransferActions(
  available: { reveal: boolean; download: boolean; hostReveal: boolean },
  remoteWorkspace: boolean
): { reveal: boolean; download: boolean } {
  const reveal = !remoteWorkspace && available.reveal && available.hostReveal
  return { reveal, download: available.download && !reveal }
}
