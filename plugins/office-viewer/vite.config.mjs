import { defineConfig, build } from 'vite'
import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'
import { resolve } from 'node:path'

/** 预览器编译成字符串，运行时内联进沙箱；没有 CDN、worker 或动态 chunk 请求。 */
export default defineConfig(async () => {
  const root = import.meta.dirname
  const preset = await fizzPluginPreset({ root })
  return {
    ...preset,
    plugins: [...preset.plugins, {
      name: 'office-sandbox-renderer',
      resolveId(id) { if (id === 'virtual:office-renderer') return '\0office-renderer' },
      async load(id) {
        if (id !== '\0office-renderer') return
        const result = await build({
          configFile: false,
          root,
          publicDir: false,
          logLevel: 'warn',
          define: { 'process.env.NODE_ENV': JSON.stringify('production') },
          build: {
            write: false,
            minify: true,
            target: 'es2020',
            lib: { entry: resolve(root, 'src/renderer/index.ts'), name: '__officeRenderer', formats: ['iife'] },
            rolldownOptions: { output: { codeSplitting: false } }
          }
        })
        const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => 'output' in item ? item.output : [])
        const chunks = outputs.filter((item) => item.type === 'chunk')
        if (chunks.length !== 1 || outputs.some((item) => item.type === 'asset')) {
          throw new Error('Office renderer must be a single self-contained script')
        }
        return `export default ${JSON.stringify(chunks[0].code)}`
      }
    }]
  }
})
