#!/usr/bin/env node
/**
 * 把语音推理 worker 打成**单文件 ESM**，放到宿主（server / desktop）能定位的位置。
 *
 *   node apps/server/scripts/build-speech.mjs --out apps/server/dist/speech
 *
 * 与 `packages/win-sandbox/build.mjs` 同一套理由：
 * - 它要在独立进程里跑（原生推理崩了不能拖着主进程一起死）；
 * - Electron 打包态的子进程读不到 asar，只能用 `app.asar.unpacked` 里的真实文件；
 * - 所以它是「随包分发的静态文件」，不是被主 bundle 内联的模块。
 *
 * `transcribe-cpp` 保持 external：它要在运行时定位 `@transcribe-cpp/<平台>` 里的原生库，
 * 内联会把 `import.meta.url` 变成主 bundle 的位置，路径探测直接失效。
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')

const outFlag = process.argv.indexOf('--out')
const outDir =
  outFlag === -1
    ? resolve(repoRoot, 'apps/server/dist/speech')
    : resolve(repoRoot, process.argv[outFlag + 1] ?? '')

await build({
  configFile: false,
  root: repoRoot,
  publicDir: false,
  logLevel: 'warn',
  build: {
    lib: {
      entry: resolve(repoRoot, 'apps/server/src/server/speech/worker.ts'),
      formats: ['es'],
      fileName: () => 'worker.mjs'
    },
    outDir,
    emptyOutDir: true,
    minify: false,
    target: 'node22',
    rollupOptions: {
      external: (id) => id === 'transcribe-cpp' || id.startsWith('node:')
    }
  }
})

console.log(`speech worker → ${outDir}/worker.mjs`)
