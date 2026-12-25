/**
 * 创建插件骨架：`node scripts/create-plugin.mjs <plugin-id>`（或 `npm run create:plugin -- <plugin-id>`）。
 *
 * 在 `plugins/<plugin-id>/` 下生成一套可直接 `npm run build` 的插件骨架：
 * - `plugin.json`：manifest（一个 `main` 视图面）
 * - `index.ts` / `client.tsx`：根目录**薄入口**（只 re-export `./src/...`）
 * - `src/server/index.ts` / `src/client/index.tsx`：服务端 / 前端实现
 * - `vite.config.mts`：直接复用 `scripts/plugin-vite-preset.mjs` 的 Vite 配置
 * - `package.json`：`scripts.build = "vite build"`
 * - `tsconfig.json`：包含根入口与 `src/**`
 *
 * 目录已存在时直接报错退出，绝不覆盖。
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pluginsDir = join(root, 'plugins')

function fail(message) {
  console.error(message)
  process.exit(1)
}

const name = (process.argv[2] ?? '').trim()
if (!name) {
  fail('用法：node scripts/create-plugin.mjs <plugin-id>（或 npm run create:plugin -- <plugin-id>）')
}
if (!NAME_RE.test(name) || name === '.' || name === '..') {
  fail(
    `插件名不合法：「${name}」\n` +
      '只允许字母 / 数字开头，后面可接字母 / 数字 / . / _ / -，最长 64 个字符。'
  )
}

const pluginDir = join(pluginsDir, name)
if (existsSync(pluginDir)) {
  fail(`目录已存在，不会覆盖：${pluginDir}`)
}

function rootViteVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const version = pkg?.devDependencies?.vite ?? pkg?.dependencies?.vite
    return typeof version === 'string' && version.trim() ? version.trim() : '^8.3.0'
  } catch {
    return '^8.3.0'
  }
}

const files = {
  'plugin.json': `${JSON.stringify(
    {
      id: name,
      name,
      version: '1.0.0',
      apiVersion: 1,
      entry: 'index.ts',
      description: `${name} 插件`,
      settings: [
        {
          id: 'message',
          title: '问候语',
          type: 'string',
          default: 'Hello'
        }
      ],
      client: {
        entry: 'client.js',
        surfaces: [{ kind: 'view', id: 'main', title: name, order: 0 }]
      }
    },
    null,
    2
  )}\n`,
  'index.ts': `/** 服务端主入口（薄壳）：实现放 src/server/，根目录只留入口与清单。 */
export { default } from './src/server/index'
`,
  'src/server/index.ts': `/**
 * ${name} 插件服务端半。
 *
 * 可用能力见 skills/create-fizz-plugin/SKILL.md：
 * ctx.tools.register / ctx.prompt.section / ctx.hooks.on /
 * ctx.rpc.handle / ctx.storage / ctx.stream / ctx.ws.handle 等；
 * 设置项在同目录 plugin.json 的 settings 里静态声明，apply 里从 config 读取。
 */
export default {
  name: '${name}',
  apply(ctx: any, config: any) {
    ctx.inject(['rpc'], (c: any) => {
      c.rpc.handle('ping', async () => {
        const message =
          typeof config?.message === 'string' && config.message.trim()
            ? config.message.trim()
            : 'Hello'
        return { message, serverTime: new Date().toLocaleString() }
      })
    })
  }
}
`,
  'client.tsx': `/** 前端主入口（薄壳）：实现放 src/client/，根目录只留入口与清单。 */
export { render } from './src/client/index'
`,
  'src/client/index.tsx': `/**
 * ${name} 插件前端半。
 *
 * 构建：在插件目录执行 \`npm run build\`（直接走 Vite + plugin-vite-preset）。
 */
import { useState } from 'react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@fizz/ui/card'

function Main({ rpc, notify }: any) {
  const [result, setResult] = useState('')

  const ping = async () => {
    try {
      const res = await rpc('ping')
      setResult(res?.message ?? 'pong')
      notify.success('pong')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-foreground">${name}</h1>
        <p className="text-sm text-muted-foreground">插件骨架：改这里开始写页面。</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>示例卡片</CardTitle>
          <CardDescription>通过 ctx.rpc 调用服务端半的 ping 方法</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void ping()}>调用 ping</Button>
          {result ? <Badge variant="secondary">{result}</Badge> : null}
        </CardContent>
      </Card>
    </div>
  )
}

export function render(surfaceId: string, ctx: any) {
  if (surfaceId === 'main') return <Main {...ctx} />
  return null
}
`,
  'vite.config.mts': `import { defineConfig } from 'vite'
import { fizzPluginPreset } from '../../scripts/plugin-vite-preset.mjs'

export default defineConfig(() => fizzPluginPreset({ root: import.meta.dirname }))
`,
  'tsconfig.json': `${JSON.stringify(
    {
      extends: '../../packages/agent-kit/tsconfig.json',
      include: ['./*.ts', './*.tsx', './src/**/*.ts', './src/**/*.tsx']
    },
    null,
    2
  )}\n`,
  'package.json': `${JSON.stringify(
    {
      private: true,
      scripts: {
        build: 'vite build'
      },
      devDependencies: {
        vite: rootViteVersion()
      }
    },
    null,
    2
  )}\n`
}

let created = false
try {
  await mkdir(pluginsDir, { recursive: true })
  // 非递归创建：并发创建同名目录时由文件系统保证只有一个成功
  await mkdir(pluginDir)
  created = true
  for (const [file, content] of Object.entries(files)) {
    const target = join(pluginDir, file)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content, 'utf8')
  }
} catch (err) {
  // 写一半失败时把刚建的目录收掉，别留一个残骨架；
  // 目录不是这次建的（并发创建撞上 EEXIST）绝不能删
  if (created) await rm(pluginDir, { recursive: true, force: true }).catch(() => undefined)
  fail(`创建失败：${err instanceof Error ? err.message : String(err)}`)
}

console.log(`已创建插件骨架：plugins/${name}`)
console.log(`下一步：\n  cd plugins/${name}\n  npm run build`)
