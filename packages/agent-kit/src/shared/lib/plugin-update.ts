/** 安装前按相同 ID 和 semver 识别更新；未知版本不推断成升级，服务端提交时仍须复检。 */
import valid from 'semver/functions/valid'
import gt from 'semver/functions/gt'

export function pluginUpdateVersion(
  preview: { id?: string; version?: string } | null | undefined,
  installed: ReadonlyArray<{ id: string; manifest: { version?: string } }>
): string | undefined {
  if (!preview?.id || !preview.version || !valid(preview.version)) return undefined
  const version = installed.find((plugin) => plugin.id === preview.id)?.manifest.version
  return version && valid(version) && gt(preview.version, version) ? version : undefined
}
