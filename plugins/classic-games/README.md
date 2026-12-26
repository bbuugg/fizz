# 经典游戏 / Classic Games

把 https://hik.win/static/games/index.html 的 20 款网页小游戏收进一个 Fizz 插件，统一在一个游戏厅标签页里浏览、搜索、按分类筛选并直接游玩。

- 所有游戏 HTML 内联进 `client.js`，不需要额外网络请求；风铃岛 3D 所需的 three.js r128 也已本地内联。
- 游戏在 `sandbox="allow-scripts allow-same-origin"` 的 `srcdoc` iframe 中运行，保留各自的最高分 / 存档；原站顶部导航与跳转脚本已移除。
- 支持返回游戏厅、重新开始和全屏。

开发时在仓库根目录运行：

```sh
node_modules/.bin/tsc --noEmit -p plugins/classic-games
npm run build:plugins -- plugins/classic-games
```

游戏原始内容位于 `src/games/<id>/index.html`，目录元数据在 `src/catalog.ts`。
