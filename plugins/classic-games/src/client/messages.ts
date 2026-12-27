const en = {
  '经典游戏': 'Classic Games',
  '共 {count} 款经典小游戏，即点即玩': '{count} classic mini-games, click to play',
  '搜索游戏名称、玩法或标签': 'Search games, genres or tags',
  '全部': 'All',
  '游戏分类': 'Game categories',
  '返回游戏厅': 'Back to arcade',
  '重新开始': 'Restart',
  '全屏': 'Fullscreen',
  '退出全屏': 'Exit fullscreen',
  '没有找到匹配的游戏': 'No matching games',
  '试试其他关键词或切换分类': 'Try another keyword or category',
  '找到 {count} 款游戏': '{count} games found',
  '开始游戏：{name}': 'Play {name}',
  '清空搜索': 'Clear search',
  '全屏失败': 'Could not enter fullscreen',
  '游戏厅': 'Arcade',
  '游戏加载失败': 'Could not start the game. Try restarting it or returning to the arcade.',
  '确认操作': 'Confirm action',
  '取消': 'Cancel',
  '确认': 'Confirm'
}
export const messages = {
  zh: Object.fromEntries(Object.keys(en).map((key) => [key, key])) as Record<string, string>,
  en
}
export type MessageKey = keyof typeof en
