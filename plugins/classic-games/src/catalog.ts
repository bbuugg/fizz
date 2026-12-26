/** 游戏目录：元数据来自 https://hik.win/static/games/index.html，HTML 内联打包，离线可玩。 */
import tetrisHtml from './games/tetris/index.html?raw'
import minesweeperHtml from './games/minesweeper/index.html?raw'
import snakeHtml from './games/snake/index.html?raw'
import pacmanHtml from './games/pacman/index.html?raw'
import tankHtml from './games/tank/index.html?raw'
import raidenHtml from './games/raiden/index.html?raw'
import spiderHtml from './games/spider/index.html?raw'
import freecellHtml from './games/freecell/index.html?raw'
import pinballHtml from './games/pinball/index.html?raw'
import goldminerHtml from './games/goldminer/index.html?raw'
import dxballHtml from './games/dxball/index.html?raw'
import bubbleHtml from './games/bubble/index.html?raw'
import sokobanHtml from './games/sokoban/index.html?raw'
import magictowerHtml from './games/magictower/index.html?raw'
import xiangqiHtml from './games/xiangqi/index.html?raw'
import chessHtml from './games/chess/index.html?raw'
import submarineHtml from './games/submarine/index.html?raw'
import miziqiHtml from './games/miziqi/index.html?raw'
import sudokurpgHtml from './games/sudokurpg/index.html?raw'
import islandHtml from './games/island/index.html?raw'
import threeR128 from './games/three-r128.min.js?raw'

export interface GameEntry {
  id: string
  path: string
  name: string
  enName: string
  desc: string
  enDesc: string
  category: string
  enCategory: string
  tags: string[]
  enTags: string[]
  icon: string
  html: string
}

const THREE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'

/** 原站顶部导航与版权链接指向游戏厅 / 主页，在插件标签页里无法跳转，直接隐藏并拦截点击。 */
const FRAME_GUARD = `<style>
a[href="../index.html"], a[href="../../"], a[href="../../../"], a[href="https://hik.win"],
a[href="https://github.com/hikwin/h5_games"], footer.site-copyright { display: none !important; }
</style><script>
document.addEventListener('click', function (event) {
  var anchor = event.target && event.target.closest ? event.target.closest('a') : null;
  if (anchor) event.preventDefault();
}, true);
</script>`

/**
 * 让每款游戏能在 srcdoc iframe 里独立运行：隐藏原站导航、去掉跳转脚本，
 * 并把 3D 关卡依赖的 three.js 换成本地内联版本。
 */
function prepareHtml(id: string, html: string): string {
  let out = html
  if (id === 'island') {
    out = out.replace(`<script src="${THREE_CDN}"></script>`, () => `<script>${threeR128}</script>`)
  }
  if (id === 'tank') {
    out = out.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/, '')
  }
  return out.replace('</head>', () => `${FRAME_GUARD}</head>`)
}

const raw: GameEntry[] = [
  {
    id: "tetris",
    path: "./tetris/index.html",
    name: "俄罗斯方块",
    enName: "Tetris",
    desc: "GameBoy 绿屏/霓虹双皮肤、幽灵落点与 Hold",
    enDesc: "Game Boy green-screen / neon dual skins, ghost piece and Hold",
    category: "街机怀旧",
    enCategory: "Arcade Classics",
    tags: ["双皮肤", "8-Bit 音效"],
    enTags: ["Dual skins", "8-bit sound"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><rect x=\"2.5\" y=\"13.5\" width=\"5.5\" height=\"5.5\" rx=\"1.2\" fill=\"#a855f7\" stroke=\"#7e22ce\" stroke-width=\"1.2\"/><rect x=\"9.25\" y=\"13.5\" width=\"5.5\" height=\"5.5\" rx=\"1.2\" fill=\"#a855f7\" stroke=\"#7e22ce\" stroke-width=\"1.2\"/><rect x=\"16\" y=\"13.5\" width=\"5.5\" height=\"5.5\" rx=\"1.2\" fill=\"#a855f7\" stroke=\"#7e22ce\" stroke-width=\"1.2\"/><rect x=\"9.25\" y=\"6.75\" width=\"5.5\" height=\"5.5\" rx=\"1.2\" fill=\"#c084fc\" stroke=\"#7e22ce\" stroke-width=\"1.2\"/></svg>",
    html: tetrisHtml
  },
  {
    id: "minesweeper",
    path: "./minesweeper/index.html",
    name: "经典扫雷",
    enName: "Classic Minesweeper",
    desc: "Win95/XP 1:1 复刻，支持双开与 xyzzy 作弊码",
    enDesc: "Win95/XP 1:1 recreation with multi-board play and the xyzzy cheat code",
    category: "益智怀旧",
    enCategory: "Puzzle Classics",
    tags: ["Win95 复刻", "xyzzy 彩蛋"],
    enTags: ["Win95 style", "xyzzy easter egg"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.2 2.2M16.5 16.5l2.2 2.2M18.7 5.3l-2.2 2.2M7.5 16.5l-2.2 2.2\" stroke=\"#1e293b\" stroke-width=\"2\" stroke-linecap=\"round\"/><circle cx=\"12\" cy=\"12\" r=\"5.5\" fill=\"#1e293b\" stroke=\"#dc2626\" stroke-width=\"1.5\"/><circle cx=\"10.2\" cy=\"10.2\" r=\"1.4\" fill=\"#ffffff\"/></svg>",
    html: minesweeperHtml
  },
  {
    id: "snake",
    path: "./snake/index.html",
    name: "经典贪吃蛇",
    enName: "Classic Snake",
    desc: "诺基亚 3310 绿屏像素/现代双皮肤，穿墙与迷宫模式",
    enDesc: "Nokia 3310 green-screen pixel / modern dual skins, wrap-around and maze modes",
    category: "街机怀旧",
    enCategory: "Arcade Classics",
    tags: ["诺基亚 3310", "穿墙 / 障碍"],
    enTags: ["Nokia 3310", "Wrap / Maze"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M4.5 18h10a3 3 0 0 0 0-6H9.5a3 3 0 0 1 0-6h6\" stroke=\"#65a30d\" stroke-width=\"3.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><circle cx=\"15.5\" cy=\"6\" r=\"1.1\" fill=\"#ffffff\"/><circle cx=\"20\" cy=\"6\" r=\"2.2\" fill=\"#ef4444\"/></svg>",
    html: snakeHtml
  },
  {
    id: "pacman",
    path: "./pacman/index.html",
    name: "吃豆人",
    enName: "Pac-Man",
    desc: "1:1 经典迷宫、4 性格幽灵 AI 与能量豆反杀",
    enDesc: "1:1 classic maze, 4 distinct ghost AIs and power-pellet comebacks",
    category: "街机怀旧",
    enCategory: "Arcade Classics",
    tags: ["Pac-Man 1:1", "4 种幽灵 AI"],
    enTags: ["Pac-Man 1:1", "4 ghost AIs"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M17.8 6.8A8.5 8.5 0 1 0 17.8 17.2L11 12z\" fill=\"#facc15\" stroke=\"#ca8a04\" stroke-width=\"1.4\" stroke-linejoin=\"round\"/><circle cx=\"10.8\" cy=\"7.6\" r=\"1.2\" fill=\"#1e293b\"/><circle cx=\"17.2\" cy=\"12\" r=\"1.4\" fill=\"#f59e0b\"/><circle cx=\"21.2\" cy=\"12\" r=\"1.4\" fill=\"#f59e0b\"/></svg>",
    html: pacmanHtml
  },
  {
    id: "tank",
    path: "./tank/index.html",
    name: "坦克大战",
    enName: "Battle City",
    desc: "经典 FC 坦克大战赛博霓虹复刻版",
    enDesc: "Cyber-neon remake of the classic FC Battle City",
    category: "动作射击",
    enCategory: "Action & Shooter",
    tags: ["HTML5 游戏", "离线畅玩"],
    enTags: ["HTML5 game", "Play offline"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><rect x=\"3.5\" y=\"7\" width=\"3.5\" height=\"13\" rx=\"1\" fill=\"#0891b2\"/><rect x=\"17\" y=\"7\" width=\"3.5\" height=\"13\" rx=\"1\" fill=\"#0891b2\"/><rect x=\"7\" y=\"9\" width=\"10\" height=\"9.5\" rx=\"1.5\" fill=\"#22d3ee\" stroke=\"#0e7490\" stroke-width=\"1.2\"/><circle cx=\"12\" cy=\"13.5\" r=\"2.8\" fill=\"#0e7490\"/><rect x=\"10.9\" y=\"3\" width=\"2.2\" height=\"8\" rx=\"1\" fill=\"#0891b2\"/></svg>",
    html: tankHtml
  },
  {
    id: "raiden",
    path: "./raiden/index.html",
    name: "雷电 · 经典街机",
    enName: "Raiden Classics",
    desc: "8 大关卡 + 8 位巨型 Boss，红蓝紫三色武器与全屏核爆",
    enDesc: "8 stages + 8 giant bosses, red/blue/purple weapons and screen-clearing nukes",
    category: "街机射击",
    enCategory: "Arcade Shooter",
    tags: ["8 大关卡", "追踪闪电"],
    enTags: ["8 stages", "Homing lightning"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M12 2.5L15 9l7 5.5-1 2.2-6-2-.8 3.8h-4.4L9 14.7l-6 2-1-2.2L9 9l3-6.5z\" fill=\"#e2e8f0\" stroke=\"#475569\" stroke-width=\"1.2\" stroke-linejoin=\"round\"/><path d=\"M12 2.5L13.8 8v9.5h-3.6V8L12 2.5z\" fill=\"#ef4444\"/><ellipse cx=\"12\" cy=\"9.5\" rx=\"1.5\" ry=\"2.8\" fill=\"#38bdf8\"/><path d=\"M9.8 19l.9 2.8.9-2.8M12.4 19l.9 2.8.9-2.8\" fill=\"#facc15\"/></svg>",
    html: raidenHtml
  },
  {
    id: "spider",
    path: "./spider/index.html",
    name: "蜘蛛纸牌",
    enName: "Spider Solitaire",
    desc: "WinXP 经典单色/双色/四色接龙与智能提示",
    enDesc: "WinXP classic 1-suit / 2-suit / 4-suit solitaire with smart hints",
    category: "棋牌怀旧",
    enCategory: "Card Classics",
    tags: ["WinXP 复刻", "无限撤销"],
    enTags: ["WinXP style", "Unlimited undo"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><rect x=\"4\" y=\"2.5\" width=\"16\" height=\"19\" rx=\"2.5\" fill=\"#ffffff\" stroke=\"#10b981\" stroke-width=\"1.8\"/><path d=\"M12 7c-2.2 2.4-4.2 4-4.2 5.6a2.4 2.4 0 0 0 4.2 1.5 2.4 2.4 0 0 0 4.2-1.5C16.2 11 14.2 9.4 12 7z\" fill=\"#1e293b\"/><path d=\"M12 14.2v3.3M10 17.5h4\" stroke=\"#1e293b\" stroke-width=\"1.6\" stroke-linecap=\"round\"/></svg>",
    html: spiderHtml
  },
  {
    id: "freecell",
    path: "./freecell/index.html",
    name: "空当接龙",
    enName: "FreeCell",
    desc: "WinXP 1:1 原版 #1~#32000 牌局与双飞收牌",
    enDesc: "WinXP 1:1 original deals #1–#32000 with supermove",
    category: "棋牌怀旧",
    enCategory: "Card Classics",
    tags: ["原版牌局号", "超级移牌"],
    enTags: ["Original deal numbers", "Supermove"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M3.5 9l3.5 2.8L12 5.5l5 6.3L20.5 9l-2 9h-13l-2-9z\" fill=\"#facc15\" stroke=\"#ca8a04\" stroke-width=\"1.6\" stroke-linejoin=\"round\"/><rect x=\"5.5\" y=\"19.5\" width=\"13\" height=\"2\" rx=\"1\" fill=\"#ca8a04\"/></svg>",
    html: freecellHtml
  },
  {
    id: "pinball",
    path: "./pinball/index.html",
    name: "三维弹球 · 太空学员",
    enName: "3D Pinball: Space Cadet",
    desc: "WinXP 经典太空学员弹球，含虫洞与军衔系统",
    enDesc: "WinXP classic Space Cadet pinball with wormholes and rank system",
    category: "街机怀旧",
    enCategory: "Arcade Classics",
    tags: ["WinXP 复刻", "物理弹球"],
    enTags: ["WinXP style", "Physics pinball"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><rect x=\"4\" y=\"2.5\" width=\"16\" height=\"19\" rx=\"3\" fill=\"#312e81\" stroke=\"#8b5cf6\" stroke-width=\"1.6\"/><circle cx=\"9.5\" cy=\"8\" r=\"1.8\" fill=\"#ec4899\"/><circle cx=\"14.5\" cy=\"8\" r=\"1.8\" fill=\"#38bdf8\"/><circle cx=\"12\" cy=\"12.2\" r=\"1.7\" fill=\"#f8fafc\"/><path d=\"M6.5 16.5l4.2 2.2M17.5 16.5l-4.2 2.2\" stroke=\"#facc15\" stroke-width=\"2.2\" stroke-linecap=\"round\"/></svg>",
    html: pinballHtml
  },
  {
    id: "goldminer",
    path: "./goldminer/index.html",
    name: "黄金矿工",
    enName: "Gold Miner",
    desc: "4399 经典复刻：大金块、钻石、炸药桶与关间商店",
    enDesc: "4399 classic remake: huge gold, diamonds, TNT and between-level shop",
    category: "街机怀旧",
    enCategory: "Arcade Classics",
    tags: ["4399 复刻", "关间商店"],
    enTags: ["4399 remake", "Between-level shop"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M4.5 19.5l9.5-9.5\" stroke=\"#92400e\" stroke-width=\"2.4\" stroke-linecap=\"round\"/><path d=\"M7.5 5.5c3.5-1 7.2.4 9.5 2.7 1.3 1.3 2 2.9 2.2 4.5l-2.6-.7c-.4-1.3-1.1-2.4-2-3.2-1.7-1.6-4.1-2.3-6.4-1.7l-.7-1.6z\" fill=\"#64748b\" stroke=\"#334155\" stroke-width=\"1.2\" stroke-linejoin=\"round\"/><polygon points=\"11.5,14.5 17.8,13.5 21,17.2 18.8,21 12.2,21 10,17.8\" fill=\"#facc15\" stroke=\"#b45309\" stroke-width=\"1.4\" stroke-linejoin=\"round\"/><polygon points=\"12.5,15.5 16.5,14.8 15.2,17.4 11.8,17.4\" fill=\"#fef08a\"/><path d=\"M5.5 11l.7-1.6.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7z\" fill=\"#fbbf24\"/></svg>",
    html: goldminerHtml
  },
  {
    id: "dxball",
    path: "./dxball/index.html",
    name: "打砖块",
    enName: "Breakout",
    desc: "DX-Ball 10 关像素图案 + 激光炮/三球/火球/磁铁",
    enDesc: "DX-Ball 10 pixel-art levels + laser, multiball, fireball and magnet power-ups",
    category: "街机怀旧",
    enCategory: "Arcade Classics",
    tags: ["DX-Ball 复刻", "五大道具"],
    enTags: ["DX-Ball remake", "Five power-ups"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><rect x=\"3\" y=\"3.5\" width=\"5.2\" height=\"3.2\" rx=\"0.8\" fill=\"#ef4444\"/><rect x=\"9.4\" y=\"3.5\" width=\"5.2\" height=\"3.2\" rx=\"0.8\" fill=\"#f59e0b\"/><rect x=\"15.8\" y=\"3.5\" width=\"5.2\" height=\"3.2\" rx=\"0.8\" fill=\"#22c55e\"/><rect x=\"6\" y=\"8\" width=\"5.5\" height=\"3.2\" rx=\"0.8\" fill=\"#38bdf8\"/><rect x=\"12.5\" y=\"8\" width=\"5.5\" height=\"3.2\" rx=\"0.8\" fill=\"#a855f7\"/><circle cx=\"12\" cy=\"14.8\" r=\"2\" fill=\"#38bdf8\"/><rect x=\"5\" y=\"18.8\" width=\"14\" height=\"2.8\" rx=\"1.4\" fill=\"#0284c7\"/></svg>",
    html: dxballHtml
  },
  {
    id: "bubble",
    path: "./bubble/index.html",
    name: "泡泡龙",
    enName: "Puzzle Bobble",
    desc: "精准反弹瞄准消除同色泡泡，悬空连锁掉落清空",
    enDesc: "Aim with bank shots to pop matching bubbles and drop floating clusters in chains",
    category: "益智消除",
    enCategory: "Match & Puzzle",
    tags: ["反弹瞄准", "连锁掉落"],
    enTags: ["Bank shots", "Chain drops"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><circle cx=\"6.2\" cy=\"6.2\" r=\"3.4\" fill=\"#ef4444\" stroke=\"#b91c1c\" stroke-width=\"1\"/><circle cx=\"5.1\" cy=\"5.1\" r=\"1\" fill=\"#ffffff\" opacity=\"0.8\"/><circle cx=\"12.2\" cy=\"6.2\" r=\"3.4\" fill=\"#3b82f6\" stroke=\"#1d4ed8\" stroke-width=\"1\"/><circle cx=\"11.1\" cy=\"5.1\" r=\"1\" fill=\"#ffffff\" opacity=\"0.8\"/><circle cx=\"18.2\" cy=\"6.2\" r=\"3.4\" fill=\"#22c55e\" stroke=\"#15803d\" stroke-width=\"1\"/><circle cx=\"17.1\" cy=\"5.1\" r=\"1\" fill=\"#ffffff\" opacity=\"0.8\"/><circle cx=\"9.2\" cy=\"11.5\" r=\"3.4\" fill=\"#facc15\" stroke=\"#ca8a04\" stroke-width=\"1\"/><circle cx=\"8.1\" cy=\"10.4\" r=\"1\" fill=\"#ffffff\" opacity=\"0.85\"/><circle cx=\"15.2\" cy=\"11.5\" r=\"3.4\" fill=\"#ec4899\" stroke=\"#be185d\" stroke-width=\"1\"/><circle cx=\"14.1\" cy=\"10.4\" r=\"1\" fill=\"#ffffff\" opacity=\"0.8\"/><circle cx=\"12\" cy=\"15.8\" r=\"0.9\" fill=\"#a855f7\"/><circle cx=\"12\" cy=\"19.5\" r=\"2.7\" fill=\"#ec4899\" stroke=\"#9d174d\" stroke-width=\"1.1\"/><circle cx=\"11.1\" cy=\"18.6\" r=\"0.8\" fill=\"#ffffff\" opacity=\"0.85\"/><path d=\"M8.5 21.8h7\" stroke=\"#64748b\" stroke-width=\"1.8\" stroke-linecap=\"round\"/></svg>",
    html: bubbleHtml
  },
  {
    id: "sokoban",
    path: "./sokoban/index.html",
    name: "经典推箱子",
    enName: "Classic Sokoban",
    desc: "精选 30 道经典烧脑关卡，支持无限撤回与寻路",
    enDesc: "30 hand-picked brain-teasing levels with unlimited undo and pathfinding",
    category: "益智解谜",
    enCategory: "Brain Teaser",
    tags: ["30 关卡", "无限撤回"],
    enTags: ["30 levels", "Unlimited undo"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><rect x=\"3.5\" y=\"3.5\" width=\"17\" height=\"17\" rx=\"2.5\" fill=\"#f59e0b\" stroke=\"#92400e\" stroke-width=\"1.8\"/><path d=\"M4.5 4.5l15 15M19.5 4.5l-15 15\" stroke=\"#92400e\" stroke-width=\"1.8\"/><rect x=\"7\" y=\"7\" width=\"10\" height=\"10\" rx=\"1\" fill=\"#fbbf24\" stroke=\"#92400e\" stroke-width=\"1.4\"/></svg>",
    html: sokobanHtml
  },
  {
    id: "magictower",
    path: "./magictower/index.html",
    name: "魔塔",
    enName: "Magic Tower",
    desc: "10 层经典魔塔闯关：固定数值显伤、怪物手册与祭坛商店",
    enDesc: "10-floor classic tower climb: fixed damage display, monster handbook and altar shop",
    category: "策略 RPG",
    enCategory: "Strategy RPG",
    tags: ["经典爬塔", "实时显伤"],
    enTags: ["Classic climb", "Live damage"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M4 20.5h16M6 20.5V8h2.5v2h2V8h3v2h2V8H18v12.5\" fill=\"#7c3aed\" stroke=\"#4c1d95\" stroke-width=\"1.6\" stroke-linejoin=\"round\"/><path d=\"M6 8V4.5h2.5V6.5h2V4.5h3V6.5h2V4.5H18V8\" fill=\"#a78bfa\" stroke=\"#4c1d95\" stroke-width=\"1.4\" stroke-linejoin=\"round\"/><path d=\"M10 20.5v-4.8a2 2 0 0 1 4 0v4.8\" fill=\"#fbbf24\" stroke=\"#4c1d95\" stroke-width=\"1.4\"/></svg>",
    html: magictowerHtml
  },
  {
    id: "xiangqi",
    path: "./xiangqi/index.html",
    name: "中国象棋",
    enName: "Chinese Chess",
    desc: "四档 AI 难度、自定义残局摆棋与悔棋",
    enDesc: "Four AI difficulty levels, custom endgame setup and undo",
    category: "棋牌益智",
    enCategory: "Board & Card",
    tags: ["人机 / 残局", "离线畅玩"],
    enTags: ["vs AI / Endgames", "Play offline"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><circle cx=\"12\" cy=\"12\" r=\"9.8\" fill=\"#fef3c7\" stroke=\"#c8322b\" stroke-width=\"1.8\"/><circle cx=\"12\" cy=\"12\" r=\"7.5\" fill=\"none\" stroke=\"#c8322b\" stroke-width=\"1\" stroke-dasharray=\"1.8 1.4\"/><text x=\"12\" y=\"16.2\" text-anchor=\"middle\" font-size=\"11.5\" font-weight=\"900\" fill=\"#c8322b\" font-family=\"KaiTi, STKaiti, Microsoft YaHei, serif\">中</text></svg>",
    html: xiangqiHtml
  },
  {
    id: "chess",
    path: "./chess/index.html",
    name: "国际象棋",
    enName: "Chess",
    desc: "内置新手教练辅助模式，边下边学走法",
    enDesc: "Built-in beginner coach mode to learn openings and tactics as you play",
    category: "棋牌益智",
    enCategory: "Board & Card",
    tags: ["新手辅助", "四档 AI"],
    enTags: ["Beginner coach", "4 AI levels"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M18.5 19.5h-13v-2l2-1.8v-2.4c0-2.2 1.2-4 3.2-5L9 5.5l2.5-2 2.4 1.8c1.9 1.3 3 3.3 3 5.8v4.6l1.6 1.8v2z\" fill=\"#3b82f6\" stroke=\"#1e3a8a\" stroke-width=\"1.5\" stroke-linejoin=\"round\"/><circle cx=\"12.2\" cy=\"8.2\" r=\"1\" fill=\"#ffffff\"/></svg>",
    html: chessHtml
  },
  {
    id: "submarine",
    path: "./submarine/index.html",
    name: "WinDepth 潜艇大战",
    enName: "WinDepth Submarine",
    desc: "1995 经典反潜驱逐战 1:1 连锁爆破复刻",
    enDesc: "1995 classic anti-submarine depth-charge game with 1:1 chain-blast remake",
    category: "复古射击",
    enCategory: "Retro Shooter",
    tags: ["Win95 复古", "连锁爆破"],
    enTags: ["Win95 retro", "Chain blasts"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M12 7.5V4h3.5\" stroke=\"#0284c7\" stroke-width=\"1.8\" stroke-linecap=\"round\"/><path d=\"M8.5 8h6l1 2.5h-8L8.5 8z\" fill=\"#38bdf8\" stroke=\"#0369a1\" stroke-width=\"1.3\"/><rect x=\"4\" y=\"10.2\" width=\"15\" height=\"6.2\" rx=\"3.1\" fill=\"#0ea5e9\" stroke=\"#0369a1\" stroke-width=\"1.4\"/><circle cx=\"9\" cy=\"13.3\" r=\"1.1\" fill=\"#fef08a\"/><circle cx=\"13.5\" cy=\"13.3\" r=\"1.1\" fill=\"#fef08a\"/><path d=\"M2.5 19.8c2-1 3.8 1 5.8 0s3.8 1 5.8 0 3.8 1 5.8 0\" stroke=\"#0284c7\" stroke-width=\"1.6\" stroke-linecap=\"round\"/></svg>",
    html: submarineHtml
  },
  {
    id: "miziqi",
    path: "./miziqi/index.html",
    name: "井字棋 · 米字棋",
    enName: "Tic-Tac-Toe & Star Chess",
    desc: "一键切换井字棋与传统米字走子棋",
    enDesc: "Switch between Tic-Tac-Toe and traditional Star (米字) moving chess",
    category: "棋牌益智",
    enCategory: "Board & Card",
    tags: ["双玩法", "三档 AI"],
    enTags: ["Two modes", "3 AI levels"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M9 3.5v17M15 3.5v17M3.5 9h17M3.5 15h17\" stroke=\"#94a3b8\" stroke-width=\"1.6\" stroke-linecap=\"round\"/><path d=\"M4.8 4.8l2.6 2.6M7.4 4.8L4.8 7.4\" stroke=\"#ef4444\" stroke-width=\"1.8\" stroke-linecap=\"round\"/><circle cx=\"18\" cy=\"18\" r=\"1.8\" stroke=\"#3b82f6\" stroke-width=\"1.8\"/></svg>",
    html: miziqiHtml
  },
  {
    id: "sudokurpg",
    path: "./sudokurpg/index.html",
    name: "数独勇者 RPG",
    enName: "Sudoku Hero RPG",
    desc: "填数斩怪、行/列/宫三倍暴击，带技能与装备升级",
    enDesc: "Fill cells to strike monsters with row/column/box triple crits; skills and gear",
    category: "益智 RPG",
    enCategory: "Puzzle RPG",
    tags: ["数独 + RPG", "草稿笔记"],
    enTags: ["Sudoku + RPG", "Draft notes"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2.5\" fill=\"#f3e8ff\" stroke=\"#9333ea\" stroke-width=\"1.8\"/><path d=\"M9 3v18M15 3v18M3 9h18M3 15h18\" stroke=\"#c084fc\" stroke-width=\"1.3\"/><text x=\"6\" y=\"7.8\" text-anchor=\"middle\" font-size=\"5.5\" font-weight=\"900\" fill=\"#7e22ce\">9</text><text x=\"12\" y=\"13.8\" text-anchor=\"middle\" font-size=\"5.5\" font-weight=\"900\" fill=\"#9333ea\">5</text><text x=\"18\" y=\"19.8\" text-anchor=\"middle\" font-size=\"5.5\" font-weight=\"900\" fill=\"#7e22ce\">1</text></svg>",
    html: sudokurpgHtml
  },
  {
    id: "island",
    path: "./island/index.html",
    name: "风铃岛 · 3D",
    enName: "Wind Chime Island 3D",
    desc: "3D 浮空群岛无限关卡平台跳跃冒险",
    enDesc: "Endless floating-island platforming adventure with double jump and gadgets",
    category: "3D 冒险",
    enCategory: "3D Adventure",
    tags: ["3D 游戏", "无限关卡"],
    enTags: ["3D game", "Endless levels"],
    icon: "<svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\"><circle cx=\"17.5\" cy=\"6\" r=\"2.2\" fill=\"#facc15\"/><path d=\"M4.5 13.5c0-2.5 3.4-4.5 7.5-4.5s7.5 2 7.5 4.5H4.5z\" fill=\"#22c55e\" stroke=\"#15803d\" stroke-width=\"1.4\"/><path d=\"M5.5 13.5h13l-2.5 5.2L12 20.5l-4-1.8-2.5-5.2z\" fill=\"#b45309\" stroke=\"#78350f\" stroke-width=\"1.4\" stroke-linejoin=\"round\"/></svg>",
    html: islandHtml
  },
]

export const games: GameEntry[] = raw.map((game) => ({ ...game, html: prepareHtml(game.id, game.html) }))

export const categories = [...new Set(games.map((game) => game.category))]

