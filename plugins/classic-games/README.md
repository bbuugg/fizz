# 经典游戏 / Classic Games

20 款小游戏在插件面板内直接运行，游戏厅使用宿主 React / UI，游戏使用原生 DOM、Canvas 2D 或 WebGL。没有整页 HTML、srcdoc、iframe、运行时 eval 或远程游戏页面。

## 重构后的结构

- `src/catalog.ts`：中英文目录元数据，合并重复分类，不携带游戏源码或 SVG 字符串。
- `src/client/NativeGame.tsx`：React 挂载桥接与宿主确认弹窗。
- `src/games/<id>/index.js`：19 款现有游戏迁移后的原生 JavaScript 模块，保留既有规则、关卡、存档键和绘制逻辑。
- `src/games/<id>/view.js`、`style.css`：原生节点描述与独立样式。页面 SEO、原站导航、外链、版权页脚和重复标题已从游戏画面中移除；来源说明见 `NOTICE.md`。
- `src/games/pinball/`：新的本地 Canvas 弹球。旧入口只有外站 iframe，没有可迁移的本地引擎，因此改为通用弹球玩法，不再声称 XP Space Cadet 原版复刻。无需下载原版贴图、音效或其他远端资源。
- `src/games/runtime.ts`、`resources.ts`：每次挂载独占的根节点、输入、坐标和资源生命周期。失焦 / 隐藏时统一释放已按下的键；单独 Ctrl 与 Ctrl + 方向键可用于坦克双人射击 / 转向，Ctrl+S 等其余组合及 Cmd 快捷键仍交给宿主。退出 / 重开时取消 RAF、定时器、监听、文件读取、观察器和音频；3D 模块额外释放几何体、材质和 WebGL renderer。
- `src/games/clock.ts`：面板隐藏、离屏或页面进入后台时暂停帧和计时器，恢复后从剩余延迟继续，不补跑隐藏期间的回调。游戏的 `performance.now()` 与 RAF 共用可暂停时钟，避免恢复后时间突跳。音频随隐藏暂停，只恢复由宿主自动暂停的音频；游戏自身的手动暂停状态不被覆盖。
- `src/games/three-r128.js`：已有的本地 Three.js r128，保留 MIT 标记并封装为模块，不写入宿主 `window.THREE`。

游戏样式使用开放 Shadow DOM 隔离，不注册自定义元素，也不改变宿主原型 / 全局对象。容器查询与容器尺寸单位跟随面板大小；棋盘与拖拽坐标相对游戏视口。**样式与生命周期隔离不是安全沙箱**，只应加载随插件分发的可信模块。

保留搜索、分类、返回、重新开始、全屏与原有本地记录。插件外壳支持中英文；迁移游戏内部的原有中文界面保留，没有宣称所有游戏已完整英文化。所有模块打包进单文件 `client.js`，进入游戏时才初始化；不访问 CDN。

## 开发与验证

```sh
node_modules/.bin/tsc --noEmit -p plugins/classic-games
node_modules/.bin/vitest run plugins/classic-games/src/games --maxWorkers=1
npm run build:plugins -- plugins/classic-games
```

现有 JavaScript 游戏逻辑继续按 JavaScript 维护；新增宿主桥接、生命周期与弹球物理使用 TypeScript。测试覆盖资源回收、Ctrl 与组合键区分、失焦松键、隐藏 / 恢复调度、音频异步回收、迟到确认、坐标、目录完整性、模块导入与弹球碰撞；这些检查不替代 20 款游戏的浏览器 / 真机操作验收。
