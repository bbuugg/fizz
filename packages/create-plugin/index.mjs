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
      engines: { fizz: '>=0.0.51' },
      settings: [{ id: 'message', title: '问候语', type: 'string', default: 'Hello' }],
      client: { entry: 'client.js', surfaces: [{ kind: 'view', id: 'main', title: name, order: 0 }] }
    }),
    'index.ts': `export { default } from './src/server/index'\n`,
    'src/server/index.ts': `import type { PluginObject } from '@fizz/plugin-sdk/server'

export default {
  name: '${name}',
  apply(ctx, config) {
    ctx.inject(['rpc'], (c) => {
      c.rpc.handle('ping', () => ({
        message: (typeof config?.message === 'string' && config.message.trim()) || 'Hello',
        serverTime: new Date().toLocaleString()
      }))
    })
  }
} satisfies PluginObject<{ message?: string }>
`,
    'client.tsx': `export { render } from './src/client/index'\n`,
    'src/client/index.tsx': `import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { useState } from 'react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@fizz/ui/card'

function Main({ rpc, notify }: PluginClientRenderContext) {
  const [result, setResult] = useState('')
  const ping = async () => {
    try {
      const res = await rpc<{ message: string }>('ping')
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
      scripts: { build: 'vite build', typecheck: 'tsc --noEmit', prepack: 'npm run typecheck && npm run build' },
      devDependencies: {
        '@fizz/plugin-sdk': '^0.1.0', '@types/node': '^24.0.0',
        '@types/react': '^19.2.2', '@types/react-dom': '^19.2.1',
        react: '^19.3.0', 'react-dom': '^19.3.0', typescript: '^7.0.2', vite: '^8.3.0'
      }
    }),
    '.gitignore': 'node_modules/\n.build/\n',
    'README.md': `# ${name}\n\nnpm install → npm run typecheck → npm run build\n\nKeep plugin.json, index.ts, src/server and client.js together when installing in Fizz.\n`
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
