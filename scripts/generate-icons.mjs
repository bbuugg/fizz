/**
 * 换 logo 的唯一入口：从仓库根 `resources/app-icon.png` 一把重建所有端的图标。
 *
 * 平时不用跑 —— 生成产物都入库，构建只读文件。只有换品牌图时才跑一次
 * `npm run icons`，之后把改动的产物一起提交。
 *
 * 为什么要统一：桌面 / 移动端脚本历史上各有自己的输入路径（build/icon.png、
 * apps/mobile/assets/logo.png），web 的 PWA 图和应用内 UI 的 logo 又没有独立脚本。
 * 只改根目录那张图会漏掉一半产物（顶栏、模型选择器里就还留着旧 logo），所以这里
 * 先把源图同步下去，再串起全部生成步骤。
 *
 * 需要 ImageMagick 7（`magick` 在 PATH），与两端 generate-icons.mjs 的要求相同。
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const source = join(root, 'resources', 'app-icon.png')

/** 各端脚本的输入始终以根图为源；平台留白在各自生成器里处理，不在此处互相覆盖。 */
for (const target of [
  join(root, 'build', 'icon.png'),
  join(root, 'apps', 'mobile', 'assets', 'logo.png')
]) {
  copyFileSync(source, target)
}

function run(relativePath) {
  console.log(`[icons] ${relativePath}`)
  execFileSync(process.execPath, [join(root, relativePath)], { stdio: 'inherit' })
}

// 桌面：build/icons/*、build/icon.ico、apps/desktop/resources/*（裁透明边后按桌面占比输出）
run('apps/desktop/scripts/generate-icons.mjs')
// 移动端：apps/mobile/assets/android/*（启动图标 / 自适应前景 / 启动屏）
run('apps/mobile/scripts/generate-icons.mjs')

// web PWA：与桌面图标同一口径，从根图直接切两档；favicon 复用 ico 产物
function magick(...args) {
  execFileSync('magick', args, { stdio: 'inherit' })
}
function resizeInto(size, target) {
  magick(
    source,
    '-background',
    'none',
    '-resize',
    `${size}x${size}`,
    '-gravity',
    'center',
    '-extent',
    `${size}x${size}`,
    '-strip',
    target
  )
}
const webPublic = join(root, 'apps', 'web', 'public')
for (const size of [192, 512]) {
  resizeInto(size, join(webPublic, `icon-${size}.png`))
}
copyFileSync(join(root, 'build', 'icon.ico'), join(webPublic, 'favicon.ico'))

// 浏览器扩展：manifest.json 里 16/32/48/128 全指向 icons/icon-192.png（一份 192 图），
// 这张不归任何端脚本管，漏了它扩展重建后工具栏还是旧图标
resizeInto(192, join(root, 'apps', 'extension', 'public', 'icons', 'icon-192.png'))

// 应用内 UI 品牌图：顶栏 AppBrand / 模型选择器「内置 Agent」/ 连接页 / 手机启动屏
// 都 import 这一份（packages/agent-kit/src/shared/assets/logo.png），换图必须一起换，
// 否则打包图标变了、界面里还挂着旧 logo
magick(
  source,
  '-background',
  'none',
  '-resize',
  '256x256',
  '-gravity',
  'center',
  '-extent',
  '256x256',
  '-strip',
  '-define',
  'png:compression-level=9',
  join(root, 'packages', 'agent-kit', 'src', 'shared', 'assets', 'logo.png')
)

// android/ 是 gitignore 的生成物：把新图铺进去，直接打 APK 才不会用旧图标
run('apps/mobile/scripts/copy-assets.mjs')

console.log('[icons] 全部完成：下次换 logo 只改 resources/app-icon.png，再跑 npm run icons')
