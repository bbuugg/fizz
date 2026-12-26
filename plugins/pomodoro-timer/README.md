# 番茄时钟 / Pomodoro Timer

在 Fizz 桌面端的「设置 → 插件 → 安装插件 → 从插件库安装」中安装「番茄时钟」，再从「桌面挂件」开启「专注搭子」。插件 ID 为 `pomodoro-timer`，不复用旧世界时钟的设置。已安装旧版时钟的用户可单独卸载旧插件。

- 点击开始，专注 25 分钟后休息 5 分钟，每完成 4 次专注改为休息 15 分钟。到点会提示，下一段需要手动开始。底部的圆点记录本组完成次数，悬停可看累计次数。
- 左侧回转箭头重置当前阶段，右侧跳过当前阶段。跳过专注不会增加次数。计时按截止时间计算，窗口关闭时不响铃；恢复时会结算已结束的阶段，不连续累加。
- 喇叭控制开始、暂停、重置和到点的音效。声音通过 Web Audio 本地合成，不用联网。重启后若系统限制自动播放，先点击挂件开启声音。
- 星光按钮控制眨眼、叶片摇摆、呼吸、打盹和庆祝动画。系统启用减少动态效果时默认静止。外部透明区域穿透，右上角保留宿主移动和关闭控件。
- 在设置中添加副本可开启独立计时器。每个实例的进度、声音和动画偏好按 `ctx.widget.instanceId` 存入本机 `localStorage`，窗口大小与位置由 Fizz 管理。

## 可选的专注联动

完成专注并增加累计次数时，插件通过 `BroadcastChannel('fizz:focus-completed:v1')` 广播 `{ id, minutes: 25 }`。同源、同存储分区的插件可以用事件 ID 去重，例如「摸鱼水族馆」会奖励 6 贝壳。跳过、重置和结束休息不发送该事件。广播不持久化，不包含窗口标识；不能用作可信的计费凭证。

## 开发

在仓库根运行：

```sh
npm run build -w @fizz/plugin-sdk
node_modules/.bin/tsc -p plugins/pomodoro-timer
node_modules/.bin/vitest run plugins/pomodoro-timer --maxWorkers=1
npm run build:plugins -- plugins/pomodoro-timer
```

`timer.ts` 为计时逻辑，`effects.ts` 为音效，`Tomato.tsx` 和 `timer.css` 为原创 SVG 角色与动画。样式打包到 `client.js`，发布时同时保留 `icon.svg`。
