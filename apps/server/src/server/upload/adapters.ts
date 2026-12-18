/**
 * 内置上传适配器：目前只有本地磁盘一种实现。
 *
 * 以前这里按 `FIZZ_UPLOAD_BACKEND` 从注册表挑实现，但仓库里从未有过第二种适配器；
 * 留着一个永远只有一项的注册表 + 环境变量，只会让「上传到底存哪」多一层无从配置的假象。
 */
import { LocalUploadAdapter } from './local'
import type { UploadAdapter } from './types'

/** 当前生效的适配器（本地） */
export function resolveUploadAdapter(): UploadAdapter {
  return new LocalUploadAdapter()
}

/** 按 URL 找管辖它的适配器；不认 → null（调用方据此拒绝这条附件引用） */
export function adapterFor(url: string): UploadAdapter | null {
  const adapter = new LocalUploadAdapter()
  return adapter.owns(url) ? adapter : null
}
