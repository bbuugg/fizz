/**
 * shadcn CLI 的 `aliases.utils` 落点（见 `apps/mobile/components.json`）。
 *
 * 手机副本里的组件直接从 npm 包 `cn` 导入 `{ cn }`；这里仅作为 shadcn `add`
 * 生成组件的统一工具入口，避免生成出来的代码 import 不存在的模块。
 */
export { cn } from 'cn'
