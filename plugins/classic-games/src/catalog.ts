/** 游戏目录只保存元数据；游戏代码按进入时加载，不再携带整页 HTML。 */
export interface GameEntry {
  id: string
  name: string
  enName: string
  desc: string
  enDesc: string
  category: string
  enCategory: string
  tags: string[]
  enTags: string[]
}

export const games: GameEntry[] = [
  {
    id: 'tetris', name: '俄罗斯方块', enName: 'Tetris',
    desc: '双皮肤、幽灵落点、暂存与消行连击', enDesc: 'Two skins, ghost pieces, Hold and line combos',
    category: '街机怀旧', enCategory: 'Arcade Classics', tags: ['双皮肤', '暂存'], enTags: ['Two skins', 'Hold']
  },
  {
    id: 'minesweeper', name: '经典扫雷', enName: 'Minesweeper',
    desc: '多档难度、双键开格与触屏长按插旗', enDesc: 'Difficulty levels, chording and touch flags',
    category: '益智解谜', enCategory: 'Puzzles', tags: ['自定义难度', '长按插旗'], enTags: ['Custom boards', 'Touch flags']
  },
  {
    id: 'snake', name: '经典贪吃蛇', enName: 'Snake',
    desc: '像素与现代双皮肤，穿墙与迷宫模式', enDesc: 'Pixel and modern skins, wrap-around and maze modes',
    category: '街机怀旧', enCategory: 'Arcade Classics', tags: ['双皮肤', '迷宫'], enTags: ['Two skins', 'Maze']
  },
  {
    id: 'pacman', name: '吃豆人', enName: 'Pac-Man',
    desc: '迷宫吃豆、四种幽灵与能量豆反击', enDesc: 'Maze chasing, four ghosts and power pellets',
    category: '街机怀旧', enCategory: 'Arcade Classics', tags: ['迷宫', '幽灵 AI'], enTags: ['Maze', 'Ghost AI']
  },
  {
    id: 'tank', name: '坦克大战', enName: 'Battle City',
    desc: '单人、双人战役与自定义地图编辑', enDesc: 'Solo and two-player campaigns with a map editor',
    category: '动作射击', enCategory: 'Action & Shooter', tags: ['双人', '地图编辑'], enTags: ['Two players', 'Map editor']
  },
  {
    id: 'raiden', name: '雷电', enName: 'Raiden',
    desc: '八大关卡、Boss 与多种武器升级', enDesc: 'Eight stages, bosses and weapon upgrades',
    category: '动作射击', enCategory: 'Action & Shooter', tags: ['八大关卡', '武器升级'], enTags: ['Eight stages', 'Upgrades']
  },
  {
    id: 'spider', name: '蜘蛛纸牌', enName: 'Spider Solitaire',
    desc: '单色、双色、四色接龙，支持提示与撤销', enDesc: 'One, two or four suits with hints and undo',
    category: '棋牌益智', enCategory: 'Board & Card', tags: ['三档难度', '撤销'], enTags: ['Three difficulties', 'Undo']
  },
  {
    id: 'freecell', name: '空当接龙', enName: 'FreeCell',
    desc: '牌局编号与超级移牌，支持撤销', enDesc: 'Numbered deals, supermoves and undo',
    category: '棋牌益智', enCategory: 'Board & Card', tags: ['牌局编号', '超级移牌'], enTags: ['Numbered deals', 'Supermoves']
  },
  {
    id: 'pinball', name: '经典弹球', enName: 'Pinball',
    desc: '本地物理弹球、双挡板与三球挑战', enDesc: 'Local physics pinball, two flippers and three balls',
    category: '街机怀旧', enCategory: 'Arcade Classics', tags: ['原生 Canvas', '离线'], enTags: ['Native Canvas', 'Offline']
  },
  {
    id: 'goldminer', name: '黄金矿工', enName: 'Gold Miner',
    desc: '抓金矿、钻石与炸药，关间商店升级', enDesc: 'Grab gold, diamonds and TNT with between-level upgrades',
    category: '街机怀旧', enCategory: 'Arcade Classics', tags: ['关间商店', '抓取'], enTags: ['Shop', 'Grappling']
  },
  {
    id: 'dxball', name: '打砖块', enName: 'Breakout',
    desc: '十关像素图案与激光、多球等道具', enDesc: 'Ten pixel-art levels with lasers and multiball',
    category: '街机怀旧', enCategory: 'Arcade Classics', tags: ['十关', '道具'], enTags: ['Ten levels', 'Power-ups']
  },
  {
    id: 'bubble', name: '泡泡龙', enName: 'Bubble Shooter',
    desc: '反弹瞄准、同色消除与悬空连锁掉落', enDesc: 'Bank shots, color matching and floating-cluster drops',
    category: '益智解谜', enCategory: 'Puzzles', tags: ['反弹瞄准', '连锁'], enTags: ['Bank shots', 'Chains']
  },
  {
    id: 'sokoban', name: '经典推箱子', enName: 'Sokoban',
    desc: '三十道关卡，支持撤回、重做与寻路', enDesc: 'Thirty levels with undo, redo and pathfinding',
    category: '益智解谜', enCategory: 'Puzzles', tags: ['三十关', '撤回'], enTags: ['Thirty levels', 'Undo']
  },
  {
    id: 'magictower', name: '魔塔', enName: 'Magic Tower',
    desc: '十层爬塔、怪物手册与祭坛商店', enDesc: 'Ten floors, a monster handbook and altar shops',
    category: '策略 RPG', enCategory: 'Strategy RPG', tags: ['爬塔', '实时显伤'], enTags: ['Tower climb', 'Damage preview']
  },
  {
    id: 'xiangqi', name: '中国象棋', enName: 'Chinese Chess',
    desc: '四档 AI、自定义残局与悔棋', enDesc: 'Four AI levels, custom endgames and undo',
    category: '棋牌益智', enCategory: 'Board & Card', tags: ['人机', '残局'], enTags: ['AI', 'Endgames']
  },
  {
    id: 'chess', name: '国际象棋', enName: 'Chess',
    desc: '内置教练辅助，边下边学走法', enDesc: 'Built-in coaching to learn as you play',
    category: '棋牌益智', enCategory: 'Board & Card', tags: ['新手辅助', '四档 AI'], enTags: ['Coaching', 'Four AI levels']
  },
  {
    id: 'submarine', name: '潜艇大战', enName: 'Submarine',
    desc: '反潜驱逐战与深水炸弹连锁爆破', enDesc: 'Depth-charge action with chain blasts',
    category: '动作射击', enCategory: 'Action & Shooter', tags: ['深水炸弹', '连锁'], enTags: ['Depth charges', 'Chain blasts']
  },
  {
    id: 'miziqi', name: '井字棋 · 米字棋', enName: 'Tic-Tac-Toe & Star Chess',
    desc: '井字棋与传统米字走子棋双玩法', enDesc: 'Tic-Tac-Toe and traditional moving-piece Star Chess',
    category: '棋牌益智', enCategory: 'Board & Card', tags: ['双玩法', '三档 AI'], enTags: ['Two modes', 'Three AI levels']
  },
  {
    id: 'sudokurpg', name: '数独勇者 RPG', enName: 'Sudoku Hero RPG',
    desc: '填数斩怪、连击、技能与装备升级', enDesc: 'Solve cells to battle monsters, use skills and upgrade gear',
    category: '策略 RPG', enCategory: 'Strategy RPG', tags: ['数独', '草稿笔记'], enTags: ['Sudoku', 'Notes']
  },
  {
    id: 'island', name: '风铃岛 · 3D', enName: 'Wind Chime Island 3D',
    desc: '浮空群岛平台跳跃、二段跳与机关', enDesc: 'Floating-island platforming, double jumps and gadgets',
    category: '3D 冒险', enCategory: '3D Adventure', tags: ['3D', '无限关卡'], enTags: ['3D', 'Endless levels']
  }
]

export const categories = [...new Set(games.map(game => game.category))]
