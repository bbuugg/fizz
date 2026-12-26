/**
 * 音视频设备枚举的纯函数助手（不触碰 navigator，方便 node 环境单测）。
 */

export interface DeviceOption {
  deviceId: string
  label: string
  kind: MediaDeviceKind
}

/**
 * 按类型筛出输入 / 输出设备：过滤空 deviceId（Chrome 未授权或默认占位有时给空串 /
 * `'default'` 之外的 `communications` 保留项保留给下游去重），同名兜底成「麦克风 1」这类可读名。
 */
export function toDeviceOptions(
  devices: ReadonlyArray<Pick<MediaDeviceInfo, 'deviceId' | 'label' | 'kind'>>,
  kind: MediaDeviceKind
): DeviceOption[] {
  const filtered = devices.filter((d) => d.kind === kind && d.deviceId !== '')
  const seen = new Set<string>()
  const unique: typeof filtered = []
  for (const d of filtered) {
    // Chromium 会同时返回 'default' 与同名物理设备：'default' 也有用（跟随系统默认），都保留
    const key = d.deviceId
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(d)
  }
  return unique.map((d, i) => ({
    deviceId: d.deviceId,
    kind: d.kind,
    label: d.label?.trim() || `${defaultKindLabel(kind)} ${i + 1}`
  }))
}

export function defaultKindLabel(kind: MediaDeviceKind): string {
  if (kind === 'audioinput') return '麦克风'
  if (kind === 'videoinput') return '摄像头'
  return '扬声器'
}

/** 本机是否有对应类别的物理 / 虚拟设备（含默认项） */
export function hasDevicesOfKind(
  devices: ReadonlyArray<Pick<MediaDeviceInfo, 'kind'>>,
  kind: MediaDeviceKind
): boolean {
  return devices.some((d) => d.kind === kind)
}
