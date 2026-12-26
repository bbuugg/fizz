#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

export async function createPlugin(parent, name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) {
    throw new Error('插件名须以字母或数字开头，只允许字母、数字、点、下划线和短横线，最长 64 个字符。')
  }
  const dir = join(parent, name)
  const files = {
    'plugin.json': json({
      id: name, name, version: '1.0.0', apiVersion: 1, entry: 'index.ts', description: `${name} 插件`,
      engines: { fizz: '>=0.0.52' },
      runtime: 'process', activationEvents: ['onRpc'], requires: { services: ['rpc'] },
      settings: [{ id: 'message', title: '问候语', type: 'string', default: 'Hello' }],
      client: { entry: 'client.js', surfaces: [{ kind: 'view', id: 'main', title: name, order: 0 }] }
    }),
    'index.ts': `export { default } from './src/server/index'\n`,
    'src/shared/rpc.ts': `export interface Methods {
  ping: { input: void; output: { message: string; serverTime: string } }
}
`,
    'src/server/index.ts': `import type { PluginObject } from '@fizz/plugin-sdk/server'
import type { RpcHandlers } from '@fizz/plugin-sdk/rpc'
import type { Methods } from '../shared/rpc'

export default {
  name: '${name}',
  apply(ctx, config) {
    ctx.inject(['rpc'], (c) => {
      const handlers: RpcHandlers<Methods> = {
        ping: () => ({
          message: (typeof config?.message === 'string' && config.message.trim()) || 'Hello',
          serverTime: new Date().toLocaleString()
        })
      }
      c.rpc.handle('ping', handlers.ping)
    })
  }
} satisfies PluginObject<{ message?: string }>
`,
    'client.tsx': `export { render } from './src/client/index'\n`,
    'src/client/index.tsx': `import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { useState } from 'react'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import type { Methods } from '../shared/rpc'
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@fizz/plugin-sdk/components'

function Main({ rpc, notify }: PluginClientRenderContext) {
  const [result, setResult] = useState('')
  const ping = async () => {
    try {
      const call: RpcClient<Methods> = rpc
      const res = await call('ping')
      setResult(res.message)
      notify.success('pong')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6">
      <Card>
        <CardHeader>
          <CardTitle>${name}</CardTitle>
          <CardDescription>通过 ctx.rpc 调用服务端的 ping 方法</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void ping()}>调用 ping</Button>
          {result ? <Badge variant="secondary">{result}</Badge> : null}
        </CardContent>
      </Card>
    </div>
  )
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  return surfaceId === 'main' ? <Main {...ctx} /> : null
}
`,
    'vite.config.mts': `import { defineConfig } from 'vite'
import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'

export default defineConfig(() => fizzPluginPreset({ root: import.meta.dirname }))
`,
    'check-release.mjs': `// 仅读取 npm 的打包清单与文件，不执行插件代码。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'

const manifest = JSON.parse(readFileSync('plugin.json', 'utf8'))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
if (manifest.apiVersion !== 1 || !manifest.id || pkg.version !== manifest.version) {
  throw new Error('请检查插件 ID、apiVersion 和两个清单的版本号')
}
const result = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath,
  'pack', '--dry-run', '--ignore-scripts', '--json'], { encoding: 'utf8' }))
const pack = Array.isArray(result) ? result[0] : result[pkg.name]
const paths = new Set(pack.files.map(file => file.path))
for (const file of ['plugin.json', manifest.entry, manifest.client.entry, 'src/server/index.ts', 'src/shared/rpc.ts']) {
  if (!paths.has(file)) throw new Error('发布包缺少文件：' + file)
}
const code = readFileSync(manifest.client.entry, 'utf8')
new Script(code, { filename: manifest.client.entry })
if (!code.includes('window.__FIZZ_PLUGIN__(' + JSON.stringify(manifest.id) + ',')) {
  throw new Error('前端产物注册 ID 不一致，请重新构建')
}
console.log(manifest.id, manifest.version, paths.size + ' files')
`,
    'tsconfig.json': json({
      compilerOptions: {
        strict: true, noEmit: true, skipLibCheck: true, target: 'ES2022', resolveJsonModule: true,
        module: 'ESNext', moduleResolution: 'bundler', jsx: 'react-jsx',
        types: ['node', 'vite/client', '@fizz/plugin-sdk/ui']
      },
      include: ['./*.ts', './*.tsx', './*.mts', './src/**/*.ts', './src/**/*.tsx']
    }),
    'package.json': json({
      name: `fizz-plugin-${name.toLowerCase()}`, version: '1.0.0', private: true,
      files: ['plugin.json', 'index.ts', 'client.js', 'src/server', 'src/shared'],
      scripts: {
        build: 'vite build', typecheck: 'tsc --noEmit',
        'check:release': 'npm run typecheck && npm run build && node check-release.mjs',
        prepack: 'npm run check:release'
      },
      devDependencies: {
        '@fizz/plugin-sdk': '^0.1.0', '@types/node': '^24.0.0',
        '@types/react': '^19.2.2', '@types/react-dom': '^19.2.1',
        react: '^19.3.0', 'react-dom': '^19.3.0', typescript: '^7.0.2', vite: '^8.3.0'
      }
    }),
    '.gitignore': 'node_modules/\n.build/\n',
    'README.md': `# ${name}\n\nnpm install → npm run typecheck → npm run build\n\nKeep plugin.json, index.ts, src/server, src/shared and client.js together when installing in Fizz. Run npm pack --dry-run before publishing.\n`
  }
  await mkdir(parent, { recursive: true })
  // 原子占位；只有成功创建目录之后才允许失败回滚。
  await mkdir(dir)
  try {
    for (const [file, content] of Object.entries(files)) {
      const target = join(dir, file)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content, 'utf8')
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  return dir
}

// npm bin 在 POSIX 上是软链接，入口比较需要解析真实路径。
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    if (!process.argv[2]) throw new Error('用法：npm create @fizz/plugin@latest my-plugin')
    const dir = await createPlugin(process.cwd(), process.argv[2].trim())
    console.log(`已创建：${dir}\n  cd ${process.argv[2].trim()}\n  npm install\n  npm run typecheck\n  npm run build`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
