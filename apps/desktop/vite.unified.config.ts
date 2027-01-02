import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { monacoAssets } from '../../scripts/monaco-assets.mjs'
import { dedupeShiki } from '../../scripts/dedupe-shiki.mjs'

/**
 * 桌面安装包的统一前端构建：一次 Vite 构建同时产出 web 与 desktop 两个入口，
 * 共享全部 chunk / monaco / 语言包，只往 `apps/desktop/out/hosted` 写一份文件。
 *
 * 为什么不能只打一份现有产物：
 * - `apps/web/dist` 是 HTTP/WS 外壳（`/src/main.tsx` + `fizz.web.theme` + PWA）；
 * - `apps/desktop/out/renderer` 是 IPC 直连外壳（`/src/renderer/main.tsx` + `fizz.desktop.theme`）。
 * 两者 UI 主体相同、外壳不同，过去各构建一次并分别放进 `extraResources/web-dist`
 * 和 asar 的 `out/renderer`，等于把 ~38MiB 的共享代码打两遍。
 *
 * 产物布局：
 * - `index.html`：web 入口，远程访问托管在 `http://<ip>:<port>/`；
 * - `desktop.html`：桌面入口，打包形态由主进程 `loadFile` 加载；
 * - `assets/`、`monaco-editor/`：两个入口共享。
 */
const REPO_ROOT = resolve(import.meta.dirname, '../..')
const APP_VERSION = JSON.parse(
  readFileSync(resolve(REPO_ROOT, 'apps/desktop/package.json'), 'utf8')
).version

/**
 * `@/...` 在两个 app 里指向不同源码根，单一构建必须按 importer 所在 app 分流。
 * 绝对路径的 `@fizz/*` alias 两端一致，沿用 web 配置的逐条映射。
 */
function scopedAtAlias(): Plugin {
  return {
    name: 'fizz-scoped-at-alias',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!source.startsWith('@/') || !importer) return null
      const path = importer.replace(/\\/g, '/')
      const base = path.includes('/apps/desktop/')
        ? resolve(REPO_ROOT, 'apps/desktop/src/renderer')
        : path.includes('/apps/web/')
          ? resolve(REPO_ROOT, 'apps/web/src')
          : null
      if (!base) return null
      return (await this.resolve(resolve(base, source.slice(2)), importer, { skipSelf: true })) ?? null
    }
  }
}

/**
 * Vite 按 HTML 相对 root 的路径输出（`apps/web/index.html`、`apps/desktop/index.html`），
 * 这里把两个入口平铺到 outDir 根并修正资源前缀，使一份目录同时满足：
 * - `web-dist/index.html`：远程访问的同源 web 入口（含 PWA 图标 / manifest / sw.js）；
 * - `web-dist/desktop.html`：Electron 主进程 `loadFile` 的桌面入口。
 */
function flattenEntries(outDir: string): Plugin {
  return {
    name: 'fizz-flatten-unified-entries',
    apply: 'build',
    closeBundle() {
      const flatten = (src: string, dst: string) => {
        const html = readFileSync(resolve(outDir, src), 'utf8')
        writeFileSync(resolve(outDir, dst), html.replaceAll('../../assets/', './assets/'))
      }
      flatten('apps/web/index.html', 'index.html')
      flatten('apps/desktop/index.html', 'desktop.html')
      const webPublic = resolve(REPO_ROOT, 'apps/web/public')
      if (existsSync(webPublic)) {
        for (const file of readdirSync(webPublic)) {
          cpSync(resolve(webPublic, file), resolve(outDir, file))
        }
      }
      rmSync(resolve(outDir, 'apps'), { recursive: true, force: true })
    }
  }
}

function moduleAliases(dir: string, prefix: string): Record<string, string> {
  const base = resolve(REPO_ROOT, dir)
  return Object.fromEntries(
    readdirSync(base)
      .filter((file) => /\.tsx?$/.test(file) && !/^index\.tsx?$/.test(file))
      .map((file) => [`${prefix}/${file.replace(/\.tsx?$/, '')}`, resolve(base, file)])
  )
}

export default defineConfig({
  root: REPO_ROOT,
  // 相对路径：桌面入口走 file://，web 入口走 http:// 根路径，两者都要求相对资产引用
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION)
  },
  plugins: [
    scopedAtAlias(),
    dedupeShiki(),
    react(),
    tailwindcss(),
    monacoAssets(),
    flattenEntries(resolve(REPO_ROOT, 'apps/desktop/out/hosted'))
  ],
  resolve: {
    alias: {
      '@fizz/agent-kit/features': resolve(REPO_ROOT, 'packages/agent-kit/src/features'),
      '@fizz/agent-kit/shared': resolve(REPO_ROOT, 'packages/agent-kit/src/shared'),
      '@fizz/agent-kit/shell': resolve(REPO_ROOT, 'packages/agent-kit/src/shell'),
      '@fizz/agent-kit': resolve(REPO_ROOT, 'packages/agent-kit/src/index.ts'),
      ...moduleAliases('packages/ui/src', '@fizz/ui'),
      '@fizz/ui/styles.css': resolve(REPO_ROOT, 'packages/ui/src/styles/index.css'),
      '@fizz/ui': resolve(REPO_ROOT, 'packages/ui/src/index.ts'),
      ...moduleAliases('packages/agent-client/src', '@fizz/agent-client'),
      '@fizz/agent-client': resolve(REPO_ROOT, 'packages/agent-client/src/index.ts'),
      '@fizz/i18n': resolve(REPO_ROOT, 'packages/i18n/src/index.ts')
    }
  },
  build: {
    outDir: resolve(REPO_ROOT, 'apps/desktop/out/hosted'),
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        index: resolve(REPO_ROOT, 'apps/web/index.html'),
        desktop: resolve(REPO_ROOT, 'apps/desktop/index.html')
      },
      output: {
        manualChunks(id: string): string | undefined {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('@xterm')) return 'xterm'
          if (id.includes('monaco-editor')) return 'monaco'
          if (id.includes('react') || id.includes('scheduler')) return 'react-vendor'
          if (id.includes('/shiki') || id.includes('@shikijs')) return undefined
          return 'vendor'
        }
      }
    }
  }
})
