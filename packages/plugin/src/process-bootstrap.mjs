// 开发态入口。发行版只运行独立构建的 runner.mjs，不依赖 TS loader / asar 虚拟路径。
import { createJiti } from 'jiti'
await createJiti(import.meta.url).import('./process-runner.ts')
