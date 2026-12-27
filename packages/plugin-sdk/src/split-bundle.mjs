/** SDK 分包产物：CJS 保留同步依赖，原生 import() 改走宿主鉴权 / IPC 加载器。 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { parseAst } from 'rolldown/parseAst'

const digest = code => createHash('sha256').update(code).digest('hex')

export function validateSplitBundle(root, code) {
  if (!code.startsWith('/* Fizz split bundle v1 */')) return
  const manifest = JSON.parse(readFileSync(join(root, 'client.manifest.json'), 'utf8'))
  if (manifest.version !== 1 || manifest.entrySha256 !== digest(code) || !Array.isArray(manifest.chunks) ||
    !manifest.chunks.some(chunk => chunk.file === manifest.entry)) throw new Error('插件分包清单与入口不匹配')
  const names = new Set()
  for (const chunk of manifest.chunks) {
    if (typeof chunk.file !== 'string' || !/^client-chunks\/[A-Za-z0-9_-]+\.js$/.test(chunk.file) || names.has(chunk.file)) {
      throw new Error('插件分包路径不合法或重复')
    }
    names.add(chunk.file)
    const bytes = readFileSync(join(root, chunk.file))
    if (bytes.length !== chunk.bytes || digest(bytes) !== chunk.sha256) throw new Error(`插件分包损坏：${chunk.file}`)
  }
  for (const chunk of manifest.chunks) {
    if (!Array.isArray(chunk.imports) || chunk.imports.some(file => !names.has(file))) throw new Error('插件分包缺少静态依赖')
  }
}

export function splitBundlePlugin({ id, root }) {
  return {
    name: 'fizz-plugin-split',
    renderChunk(code, chunk) {
      const dynamicFiles = new Set(chunk.dynamicImports.map(file => `./${basename(file)}`))
      const edits = []
      const isMember = (node, object, property) => node?.type === 'MemberExpression' &&
        !node.computed && node.object?.name === object && node.property?.name === property
      const walk = (node, visit) => {
        if (!node || typeof node !== 'object') return
        if (typeof node.type === 'string') visit(node)
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) { for (const item of value) walk(item, visit) }
          else if (value && typeof value === 'object') walk(value, visit)
        }
      }
      walk(parseAst(code), node => {
        if (node.type === 'MetaProperty' && node.meta.name === 'import') {
          // chunk 运行在内存中，没有可直接请求的静态 URL；保留虚拟模块身份（库的 Node 分支也可能引用它）。
          edits.push({ start: node.start, end: node.end, text: '__FIZZ_META__' })
        }
        if (node.type === 'ImportExpression') {
          // 第三方库的可选 Node/Worker 分支可能保留变量 import；运行时也只能命中宿主白名单。
          edits.push({ start: node.start, end: node.start + 6, text: '__FIZZ_IMPORT__' })
        }
        // Rolldown 的内部动态 import 会变成 Promise.resolve().then(() => require(...))。
        // 先异步取齐模块，再执行原回调，保留 __toESM 等命名空间互操作与异常语义。
        const receiver = node.callee?.object
        if (node.type !== 'CallExpression' || node.callee?.property?.name !== 'then' ||
          receiver?.type !== 'CallExpression' || receiver.arguments.length ||
          !isMember(receiver.callee, 'Promise', 'resolve')) return
        const callback = node.arguments[0]
        if (callback?.type !== 'ArrowFunctionExpression' && callback?.type !== 'FunctionExpression') return
        const requires = []
        walk(callback.body, child => {
          if (child.type === 'CallExpression' && child.callee?.name === 'require' &&
            typeof child.arguments[0]?.value === 'string' && dynamicFiles.has(child.arguments[0].value)) {
            requires.push(child.arguments[0].value)
          }
        })
        if (requires.length === 1) edits.push({ start: receiver.start, end: receiver.end,
          text: `__FIZZ_IMPORT__(${JSON.stringify(requires[0])})` })
      })
      for (const edit of edits.sort((a, b) => b.start - a.start)) {
        code = code.slice(0, edit.start) + edit.text + code.slice(edit.end)
      }
      return { code, map: null }
    },
    writeBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter(item => item.type === 'chunk')
      const entry = chunks.find(item => item.isEntry)
      if (!entry || !entry.exports.some(name => name === 'render' || name === 'default')) {
        throw new Error(`${root} 的前端入口必须导出 render 或默认导出`)
      }
      const css = Object.values(bundle).filter(item => item.type === 'asset' && item.fileName.endsWith('.css'))
        .map(item => item.source.toString()).join('\n')
      const assets = Object.values(bundle).filter(item => item.type === 'asset' && !item.fileName.endsWith('.css'))
      if (assets.length) throw new Error(`插件分包暂只支持 JS chunk，静态资源请内联：${assets.map(item => item.fileName).join('、')}`)
      const metadata = chunks.map(item => ({
        file: item.fileName, imports: item.imports.filter(name => name.startsWith('client-chunks/')),
        bytes: Buffer.byteLength(item.code), sha256: digest(item.code)
      }))
      const code = `/* Fizz split bundle v1 */\nwindow.__FIZZ_PLUGIN__(${JSON.stringify(id)}, async (__FIZZ_HOST__) => {\n` +
        `if (!__FIZZ_HOST__.loadModule) throw new Error('当前宿主不支持插件分包，请升级 Fizz');\n` +
        (css ? `__FIZZ_HOST__.injectStyle(${JSON.stringify(css)});\n` : '') +
        `let mod = await __FIZZ_HOST__.loadModule(${JSON.stringify(entry.fileName)});\n` +
        `if (typeof mod.render !== 'function' && mod.default) mod = typeof mod.default === 'function' ? { render: mod.default } : mod.default;\nreturn mod;\n});\n`
      if (metadata.length > 512 || metadata.some(item => item.bytes > 10 * 1024 * 1024) ||
        metadata.reduce((n, item) => n + item.bytes, 0) > 20 * 1024 * 1024) {
        throw new Error('插件分包超限：最多 512 个，每个 10MB，合计 20MB')
      }
      const manifest = { version: 1, entry: entry.fileName, entrySha256: digest(code), chunks: metadata }
      const publish = (file, content) => {
        const temp = join(root, '.build', `${basename(file)}.publish`)
        writeFileSync(temp, content)
        renameSync(temp, file)
      }
      // 内容寻址 chunk 先发布、入口最后发布。中途混用由宿主的版本/摘要检查拒绝。
      for (const item of chunks) {
        const path = join(root, item.fileName)
        mkdirSync(dirname(path), { recursive: true })
        publish(path, item.code)
      }
      publish(join(root, 'client.manifest.json'), JSON.stringify(manifest))
      publish(join(root, 'client.js'), code)
      // 已打开的旧版本只允许使用已缓存模块；延迟请求会按 rev 拒绝，旧文件可安全回收。
      const keep = new Set(chunks.map(item => basename(item.fileName)))
      for (const file of readdirSync(join(root, 'client-chunks'))) {
        if (!keep.has(file)) rmSync(join(root, 'client-chunks', file), { recursive: true, force: true })
      }
      rmSync(join(root, '.build'), { recursive: true, force: true })
      console.log(`built ${id}: client.js ${(Buffer.byteLength(code) / 1024).toFixed(1)} KB + ${chunks.length} chunks (${(metadata.reduce((n, c) => n + c.bytes, 0) / 1024).toFixed(1)} KB)`)
    }
  }
}
