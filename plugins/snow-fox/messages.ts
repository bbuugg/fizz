export const en = {
  '自主互动': 'Autonomous actions', '甩抛力度': 'Throw strength', '关闭甩抛': 'Off', '轻柔': 'Gentle', '标准': 'Normal',
  '内置小麦': 'Built-in Wheat', '本地模型': 'Local model', '透明动画': 'Transparent video',
  '导入角色包': 'Import character', '恢复内置小麦': 'Restore Wheat',
  '无法导入角色包，请检查文件名、格式和总大小': 'Could not import the character. Check file names, formats and total size.',
  '角色包加载失败，已使用内置小麦': 'Could not load character. Restored Wheat.',
  '选择一个 GLB、VRM（可同时选 VRMA 动作）或含 idle.webm 的动画包（共 ≤96 MiB）': 'Select one GLB, a VRM with optional VRMA motions, or videos including idle.webm (≤96 MiB total).',
  '摸摸小麦，拖动或用方向键移动': 'Pet Wheat. Drag or use arrow keys to move.', '喂零食': 'Give a treat', '击掌': 'High five', '玩球': 'Play ball',
  '睡一会儿': 'Take a nap', '叫醒小麦': 'Wake Wheat', '嗷呜～': 'Yip~', '再摸摸嘛': 'More pats!',
  '好舒服呀': 'That feels good!', '好香！': 'Yum!', '接住啦！': 'Got it!', '啪！': 'High five!', '醒啦！': 'I’m up!',
  '小麦睡着了': 'Wheat is asleep', '和小麦玩': 'Play with Wheat', '小麦的小窝': 'Wheat’s den',
  '好感度': 'Affection', '饥饿值': 'Hunger', '衣橱': 'Wardrobe', '桃雪': 'Peach snow', '绛梅': 'Crimson plum',
  '月蓝': 'Moonlight blue', '鎏金': 'Gilded silk', '自主散步': 'Take walks', '追逐鼠标': 'Chase cursor',
  '肚子咕咕叫…': 'Hungry…', '吃饱啦！': 'All full!', '陪你工作…': 'Working…', '等你审批！': 'Approval needed!',
  '忙完啦！': 'All quiet!', '好想你呀': 'Missed you!', '休息中': 'Resting', '小麦': 'Wheat', '回到右下角': 'Move to bottom right',
  '跳个舞': 'Dance', '不跳啦': 'Stop dancing', '一起摇摆！': 'Dance with me!',
  '显示位置': 'Where Wheat appears', '工作台内显示': 'Show in workbench',
  '关闭后只隐藏工作台内的小麦，不影响桌面挂件。': 'Hides Wheat in the workbench only; the desktop widget is not affected.',
  '桌面小麦由「设置 → 插件 → 桌面挂件」单独控制，两边互不影响。': 'Desktop Wheat is controlled separately in Settings → Plugins → Desktop widgets.'
}
export const messages = { zh: Object.fromEntries(Object.keys(en).map(key => [key, key])), en }
export type MessageKey = keyof typeof en
export type Translate = (key: MessageKey) => string
export const pats = ['嗷呜～', '好舒服呀', '再摸摸嘛'] as const
export const replies = { eat: '好香！', ball: '接住啦！', paw: '啪！', wake: '醒啦！', sleep: '小麦睡着了', dance: '一起摇摆！' } as const
export const outfitNames = { mint: '桃雪', berry: '绛梅', sailor: '月蓝', crown: '鎏金' } as const
