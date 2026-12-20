#!/usr/bin/env node
/**
 * 统一改版本号。
 *
 *   npm run version:set -- v0.1.3
 *   npm run version:set -- 0.1.3
 *
 * 写版本号前检查全部 Termux 启动器包、双架构 ELF / 依赖 / 许可证 / 源码，以及
 * Node 基础镜像的双架构和实际版本；全部通过才写入版本号、锁定输入和镜像 digest。
 * 不自动升级 npm / Electron / Capacitor，不运行 Docker 或下载的 Android 程序。
 *
 * 改这些地方：
 *   · 根 package.json
 *   · 所有 apps/<name>/package.json
 *   · package-lock.json 里对应的 version 字段（根 + 各 workspace 条目）
 *   · apps/server 里三处硬编码的版本号（app.ts 的 VERSION、
 *     /api/health 与 state-ws 的 `version`）—— 它们不读 package.json，
 *     漏掉会出现「装的包是新版、接口自报旧版」。
 *
 * 不碰 packages/*：它们是内部包、依赖关系用 `*`，版本号不参与发布。
 * 不碰 apps/mobile/android/**：那是 cap sync 的生成物（已 ignore）。
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refreshLauncherInputs } from './version-runtime.mjs'
import { refreshNodeImages } from './version-images.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

function fail(message) {
  console.error(`\n[version] ${message}\n`)
  process.exit(1)
}

const raw = process.argv[2]?.trim()
if (!raw) {
  fail('缺少 tag 号。用法：npm run version:set -- v0.1.3（也接受不带 v 的 0.1.3）')
}

const version = raw.replace(/^v/i, '')
if (!SEMVER.test(version)) {
  fail(`不是合法的版本号：${raw}。示例：v0.1.3 / 1.2.0 / 1.2.0-beta.1`)
}

// 网络预检必须在任何版本文件写入之前完成，失败时保留当前发布配置。
const launcherFile = join(ROOT, 'apps/mobile/runtime/prepare-launcher.mjs')
const launcherBefore = readFileSync(launcherFile, 'utf8')
const dockerFile = join(ROOT, 'apps/mobile/runtime/Dockerfile')
const dockerBefore = readFileSync(dockerFile, 'utf8')
const lockFile = join(ROOT, 'package-lock.json')
const lock = readJson(lockFile)
let launcher
let images
const log = (message) => console.log(`[version] ${message}`)
log('检查 Android 启动器依赖和 Node 基础镜像…')
try {
  // npm ci 以 lock 为准。原生包必须有精确锁定输入，平台工具只报告版本与 Node 要求。
  for (const name of ['node-pty', 'ssh2', 'koffi', 'transcribe-cpp', 'cpu-features', 'electron', '@capacitor/cli', '@capacitor/core', '@capacitor/android']) {
    const pkg = lock.packages?.[`node_modules/${name}`]
    if (!pkg?.version || !SEMVER.test(pkg.version) || !pkg.integrity) {
      if (['node-pty', 'ssh2', 'koffi', 'transcribe-cpp'].includes(name)) throw new Error(`${name} 缺少版本锁或完整性信息`)
      log(`${name} 未找到完整的锁定信息，请核对`)
      continue
    }
    log(`${name} ${pkg.version}${pkg.engines?.node ? `（Node ${pkg.engines.node}）` : ''}`)
    for (const [dependency, required] of Object.entries(pkg.optionalDependencies ?? {})) {
      if (!/\/(?:koffi-)?linux-(?:arm64|x64)(?:-|$)/.test(dependency)) continue
      const binary = lock.packages[`node_modules/${dependency}`]
      if (binary?.version !== required || !binary.integrity) throw new Error(`${dependency} 缺少对应的原生包锁定信息：${required}`)
    }
  }
  launcher = await refreshLauncherInputs(launcherBefore, { log })
  images = await refreshNodeImages(dockerBefore, { log })
} catch (error) {
  fail(`运行时依赖检查失败，未写入版本号：${error instanceof Error ? error.message : error}`)
}

const changed = []
const unchanged = []
const pending = new Map()

/** 读 JSON 时保留原文件的缩进与结尾换行（这两个文件都是 2 空格 + 末尾换行）。 */
function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function stageJson(file, data) {
  pending.set(file, `${JSON.stringify(data, null, 2)}\n`)
}

function setVersion(holder, label) {
  if (typeof holder?.version !== 'string') fail(`${label} 缺少版本字段，未写入版本号`)
  if (holder.version === version) {
    unchanged.push(label)
    return
  }
  const from = holder.version
  holder.version = version
  changed.push(`${label}: ${from} -> ${version}`)
}

// ---- package.json（根 + apps/*）--------------------------------------------
const rootPkgFile = join(ROOT, 'package.json')
const rootPkg = readJson(rootPkgFile)
setVersion(rootPkg, 'package.json')
stageJson(rootPkgFile, rootPkg)

const appsDir = join(ROOT, 'apps')
const appNames = readdirSync(appsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => {
    try {
      readFileSync(join(appsDir, name, 'package.json'))
      return true
    } catch {
      return false
    }
  })
  .sort()

for (const name of appNames) {
  const file = join(appsDir, name, 'package.json')
  const pkg = readJson(file)
  setVersion(pkg, `apps/${name}/package.json`)
  stageJson(file, pkg)
}

// ---- package-lock.json -----------------------------------------------------
setVersion(lock.packages[''], 'package-lock.json (root)')
setVersion(lock, 'package-lock.json (lock.version)')
for (const name of appNames) {
  const key = `apps/${name}`
  setVersion(lock.packages[key], `package-lock.json (${key})`)
}
stageJson(lockFile, lock)

// ---- apps/server 里硬编码的版本号 -------------------------------------------
function replaceInFile(file, pattern, label) {
  const text = readFileSync(file, 'utf8')
  if (!pattern.test(text)) fail(`${label} 没匹配到版本号，未写入版本号`)
  const next = text.replace(pattern, (_match, prefix, suffix) => `${prefix}${version}${suffix}`)
  if (next === text) {
    unchanged.push(label)
    return
  }
  pending.set(file, next)
  changed.push(label)
}

replaceInFile(
  join(ROOT, 'apps/server/src/app.ts'),
  /(const VERSION = ')[^']*(')/,
  'apps/server/src/app.ts (VERSION)'
)
replaceInFile(
  join(ROOT, 'apps/server/src/api/health/route.ts'),
  /(name: 'fizz-server',\s*\n\s*version: ')[^']*(')/,
  'apps/server/src/api/health/route.ts (version)'
)
replaceInFile(
  join(ROOT, 'apps/server/src/server/state-ws.ts'),
  /(name: 'fizz-server',\s*\n\s*version: ')[^']*(')/,
  'apps/server/src/server/state-ws.ts (version)'
)

// 远端检查和所有本地替换都成功后才开始写盘。
if (launcher.text !== launcherBefore) pending.set(launcherFile, launcher.text)
if (images.text !== dockerBefore) pending.set(dockerFile, images.text)
for (const [file, text] of pending) writeFileSync(file, text)

// ---- 汇总 ------------------------------------------------------------------
for (const input of launcher.updates) {
  log(`${input.name} 双架构 / ELF / 依赖 / 来源检查通过：${input.previous} -> ${input.version}`)
}
log(`Node ${images.nodeVersion} 双架构检查通过，Dockerfile 已锁定镜像 digest`)
log('npm / Electron / Capacitor 保持现有 package-lock.json 锁定版本，不自动升级')
if (changed.length > 0) {
  console.log(`[version] 已更新到 ${version}：`)
  for (const line of changed) console.log(`  · ${line}`)
} else {
  console.log(`[version] 所有位置已经是 ${version}，无需改动`)
}
if (unchanged.length > 0) {
  console.log(`[version] 已是 ${version}：${unchanged.join('、')}`)
}
