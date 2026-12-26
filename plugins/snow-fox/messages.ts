export const en = {
  '摸摸小麦，拖动或用方向键移动': 'Pet Wheat. Drag or use arrow keys to move.', '喂零食': 'Give a treat', '击掌': 'High five', '玩球': 'Play ball',
  '睡一会儿': 'Take a nap', '叫醒小麦': 'Wake Wheat', '嗷呜～': 'Yip~', '再摸摸嘛': 'More pats!',
  '好舒服呀': 'That feels good!', '好香！': 'Yum!', '接住啦！': 'Got it!', '啪！': 'High five!', '醒啦！': 'I’m up!',
  '小麦睡着了': 'Wheat is asleep', '和小麦玩': 'Play with Wheat', '小麦的小窝': 'Wheat’s den',
  '好感度': 'Affection', '饥饿值': 'Hunger', '衣橱': 'Wardrobe', '桃雪': 'Peach snow', '绛梅': 'Crimson plum',
  '月蓝': 'Moonlight blue', '鎏金': 'Gilded silk', '自主散步': 'Take walks', '追逐鼠标': 'Chase cursor',
  '肚子咕咕叫…': 'Hungry…', '吃饱啦！': 'All full!', '陪你工作…': 'Working…', '等你审批！': 'Approval needed!',
  '忙完啦！': 'All quiet!', '好想你呀': 'Missed you!', '休息中': 'Resting', '小麦': 'Wheat', '回到右下角': 'Move to bottom right',
  '跳个舞': 'Dance', '不跳啦': 'Stop dancing', '一起摇摆！': 'Dance with me!'
}
export const messages = { zh: Object.fromEntries(Object.keys(en).map(key => [key, key])), en }
export type MessageKey = keyof typeof en
export type Translate = (key: MessageKey) => string
export const pats = ['嗷呜～', '好舒服呀', '再摸摸嘛'] as const
export const replies = { eat: '好香！', ball: '接住啦！', paw: '啪！', wake: '醒啦！', sleep: '小麦睡着了', dance: '一起摇摆！' } as const
export const outfitNames = { mint: '桃雪', berry: '绛梅', sailor: '月蓝', crown: '鎏金' } as const
