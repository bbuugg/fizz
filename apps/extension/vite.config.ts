import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { monacoAssets } from '../../scripts/monaco-assets.mjs'
import { dedupeShiki } from '../../scripts/dedupe-shiki.mjs'

const APP_ROOT = import.meta.dirname
/** 仓库根：`apps/extension` 往上两层 */
const REPO_ROOT = resolve(APP_ROOT, '../..')
/** 手机版工程：UI / 外壳源码整棵复用它的 */
const MOBILE_ROOT = resolve(REPO_ROOT, 'apps/mobile')

/**
 * 把目录下的模块逐条映射成 alias。
 *
 * ⚠️ 不能写带斜杠的通配（`@rollup/plugin-alias` 的 `matches` 只认 `===` 与
 * `startsWith(find + '/')`，带斜杠的 find 永不命中）；也不能只写包名本体（会被拼成
 * `…/index.ts/button`）。所以逐条展开 —— 与 `apps/web` / `apps/mobile` 逐字同源。
 */
function moduleAliases(dir: string, prefix: string): Record<string, string> {
  const base = resolve(MOBILE_ROOT, dir)
  return Object.fromEntries(
    readdirSync(base)
      .filter((file) => /\.tsx?$/.test(file) && !/^index\.tsx?$/.test(file))
      .map((file) => [`${prefix}/${file.replace(/\.tsx?$/, '')}`, resolve(base, file)])
  )
}

/**
 * 生成 `dist/manifest.json`。
 *
 * 版本号从 `package.json` 取：MV3 的 `version` 必须与产物对得上，手写两处必然有一天忘掉
 * 其中一处（和仓库里「版本号只有一处算数」那条规矩同一个道理）。源文件 `manifest.json`
 * 留在工程根、**不**进 `public/` —— 放了会被原样拷进 dist，盖掉这里注入的版本。
 */
function chromeManifest(): Plugin {
  return {
    name: 'chrome-manifest',
    apply: 'build',
    generateBundle() {
      const pkg = JSON.parse(readFileSync(resolve(APP_ROOT, 'package.json'), 'utf8')) as {
        version: string
      }
      const manifest = JSON.parse(readFileSync(resolve(APP_ROOT, 'manifest.json'), 'utf8')) as Record<
        string,
        unknown
      >
      manifest.version = pkg.version
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify(manifest, null, 2)}\n`
      })
    }
  }
}

/**
 * Chrome 扩展（MV3）的构建配置。
 *
 * ## 外壳整棵复用 `apps/mobile`
 *
 * `@` 别名指向 `../../../apps/mobile/src`：`App` / `app/*` / `ui/*` / `features/settings/*` /
 * `styles.css` 全部直接吃手机版源码，不再在本工程维护一份 UI 快照 —— 手机版后续改界面、
 * 改交互，扩展下一次构建自动跟上。
 *
 * 本工程只提供扩展自己的胶水：
 *
 * 1. `src/bootstrap.ts` —— 注入扩展宿主与服务端地址（先于 agent-kit store 求值）；
 * 2. `src/host.ts` —— 宿主实现（存储键前缀 `fizz.ext.*`、Chrome `openExternal`）；
 * 3. `src/server-url.ts` / `src/runtime/remote-connection.ts` —— 精确别名覆盖手机版同名
 *    模块，把服务地址与连接记录留在 `fizz.ext.*` 下；
 * 4. `manifest.json` + `public/background.js` —— 扩展自己的壳（侧栏 / 右键菜单）。
 *
 * 其余别名（`@fizz/agent-kit` 的 ModelPicker / BranchPicker / settings 替换、`@fizz/ui`
 * 的抽屉版 dialog、包级路径）与 `apps/mobile/vite.config.ts` 逐条对齐；改那边时记得同步。
 *
 * ## 与 web / mobile 的差异
 *
 * - `base: '/'`：扩展页面在 `chrome-extension://<id>/index.html`，绝对路径照样对；
 * - 不做 `/api` 代理：请求全部是**跨源**打到用户登录时填的服务端（扩展有
 *   `host_permissions`，不受 CORS 约束）。dev 端口 5190 只用于调样式，登录页照常填地址；
 * - `emptyOutDir: true`：整目录清干净，避免带哈希的旧产物残留累积。
 */
export default defineConfig({
  root: APP_ROOT,
  base: '/',
  define: {
    // 设置侧栏底部显示版本号（见 `@fizz/agent-kit` 的 `shared/lib/app-version.ts`）
    __APP_VERSION__: JSON.stringify(
      (JSON.parse(readFileSync(resolve(APP_ROOT, 'package.json'), 'utf8')) as { version: string })
        .version
    )
  },
  plugins: [dedupeShiki(), react(), tailwindcss(), chromeManifest(), monacoAssets()],
  resolve: {
    alias: {
      // 扩展自己的精确覆盖：必须排在 `@` 之前（alias 按表顺序取第一个命中项）
      '@/server-url': resolve(APP_ROOT, 'src/server-url.ts'),
      '@/runtime/remote-connection': resolve(APP_ROOT, 'src/runtime/remote-connection.ts'),
      // 其余 `@/...` 整棵指向手机版源码（外壳 / 设置页 / 手机 UI）
      '@': resolve(MOBILE_ROOT, 'src'),

      // 手机模型选择器独立实现：沿用共享数据/业务逻辑，但外壳用手机底部抽屉，不污染 Web 组件。
      '@fizz/agent-kit/features/chat/ModelPicker': resolve(
        MOBILE_ROOT,
        'src/app/layout/MobileModelPicker.tsx'
      ),
      // 手机分支选择器同理：共享 BranchPicker 用 Popover，手机版换成底部抽屉 / 居中弹窗。
      '@fizz/agent-kit/features/chat/BranchPicker': resolve(
        MOBILE_ROOT,
        'src/app/layout/MobileBranchPicker.tsx'
      ),
      // 以下设置页组件不做手机副本：精确排在 settings 目录别名之前，直接共用 agent-kit 实现
      '@fizz/agent-kit/features/settings/CliAgentsTab': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/CliAgentsTab.tsx'
      ),
      '@fizz/agent-kit/features/settings/DefaultFileOpenersTab': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/DefaultFileOpenersTab.tsx'
      ),
      // 网络代理表单无平台差异，手机 / 扩展直接共用共享实现（不另起副本）
      '@fizz/agent-kit/features/settings/ProxySection': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/ProxySection.tsx'
      ),
      '@fizz/agent-kit/features/settings/DesktopLauncherSettings': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/DesktopLauncherSettings.tsx'
      ),
      '@fizz/agent-kit/features/settings/SettingsShell': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/SettingsShell.tsx'
      ),
      '@fizz/agent-kit/features/settings/SettingsTabContent': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/SettingsTabContent.tsx'
      ),
      '@fizz/agent-kit/features/settings/DesktopSettingsPanel': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/DesktopSettingsPanel.tsx'
      ),
      '@fizz/agent-kit/features/settings/MobileSettingsPanel': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/MobileSettingsPanel.tsx'
      ),
      '@fizz/agent-kit/features/settings/ModelOAuthLoginPanel': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/ModelOAuthLoginPanel.tsx'
      ),
      '@fizz/agent-kit/features/settings/useModelOAuth': resolve(
        REPO_ROOT,
        'packages/agent-kit/src/features/settings/useModelOAuth.ts'
      ),
      // 手机设置页独立副本：必须排在下面通用 features 之前
      '@fizz/agent-kit/features/settings': resolve(MOBILE_ROOT, 'src/features/settings'),
      // 领域组件包：`features/*` / `shared/*` / `shell/*` 三段前缀必须排在包名本体之前
      // （alias 是前缀替换，`@fizz/agent-kit` 会吃掉所有 `@fizz/agent-kit/…`）
      '@fizz/agent-kit/features': resolve(REPO_ROOT, 'packages/agent-kit/src/features'),
      '@fizz/agent-kit/shared': resolve(REPO_ROOT, 'packages/agent-kit/src/shared'),
      '@fizz/agent-kit/shell': resolve(REPO_ROOT, 'packages/agent-kit/src/shell'),
      '@fizz/agent-kit': resolve(REPO_ROOT, 'packages/agent-kit/src/index.ts'),

      // 手机专属 UI 副本（逐条展开）。`@fizz/ui/dialog` / `@fizz/ui/alert-dialog` 换成
      // **底部抽屉**（与 `apps/mobile/vite.config.ts` 同一套替换规则）
      ...withMobileModals(moduleAliases('src/ui', '@fizz/ui')),
      '@fizz/ui/styles.css': resolve(REPO_ROOT, 'packages/ui/src/styles/index.css'),
      '@fizz/ui': resolve(MOBILE_ROOT, 'src/ui/index.ts'),

      // 客户端能力层（API + 宿主契约 + 浏览器兜底）
      ...moduleAliases('../../packages/agent-client/src', '@fizz/agent-client'),
      '@fizz/agent-client': resolve(REPO_ROOT, 'packages/agent-client/src/index.ts'),

      '@fizz/i18n': resolve(REPO_ROOT, 'packages/i18n/src/index.ts'),
    }
  },
  server: {
    port: 5190,
    // 允许读仓库里其它目录（共享包在 ../../packages，复用源码在 ../mobile）
    fs: { allow: [REPO_ROOT] }
  },
  build: {
    outDir: resolve(APP_ROOT, 'dist'),
    emptyOutDir: true,
    // 不开 sourcemap：产物就是「装进浏览器的那份」，多一个 .map 只是多一层暴露面
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string): string | undefined {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('@xterm')) return 'xterm'
          if (id.includes('monaco-editor')) return 'monaco'
          if (id.includes('react') || id.includes('scheduler')) return 'react-vendor'
          // shiki 走默认拆分：语言 / 主题本就按需动态 import，合起来会成 10MB 巨块
          if (id.includes('/shiki') || id.includes('@shikijs')) return undefined
          return 'vendor'
        }
      }
    }
  }
})

/**
 * 把 `@fizz/ui/dialog` / `@fizz/ui/alert-dialog` 换成手机版里的抽屉实现。
 *
 * 两个入口都要换：只换 Dialog 时确认框（`useConfirm` 的「重试这条消息」这类）还是居中卡片，
 * 与其它弹窗形态对不上（见 `apps/mobile/vite.config.ts` 里那段长注释）。
 *
 * ⚠️ 必须 `delete` 之后再赋值：对象给**已有键**重新赋值不会改变它的位置，而 alias 按表
 * 顺序命中 —— 旧键留在前面的话新路径永远不生效（构建不报错，只是抽屉没出现）。
 */
function withMobileModals(aliases: Record<string, string>): Record<string, string> {
  delete aliases['@fizz/ui/dialog']
  aliases['@fizz/ui/dialog'] = resolve(MOBILE_ROOT, 'src/app/mobile-dialog.tsx')
  delete aliases['@fizz/ui/alert-dialog']
  aliases['@fizz/ui/alert-dialog'] = resolve(MOBILE_ROOT, 'src/app/mobile-alert-dialog.tsx')
  return aliases
}
