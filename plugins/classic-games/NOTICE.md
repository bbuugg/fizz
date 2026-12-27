# 来源与第三方说明 / Notices

## 既有游戏源码

本次原生化迁移使用仓库中已经存在的 19 款游戏源码、关卡和资源，未从外部站点拉取游戏：

- 原始目录来源记录：https://hik.win/static/games/index.html
- 原始页面包含的版权声明：© 2026 hik.win · 版权所有。
- 原始源码相关链接：https://github.com/hikwin/h5_games

原页面中的站点导航、SEO 元数据、社交分享元数据与可见页脚不属于插件运行界面，迁移时移除；来源与版权信息保留在本文件中。本次改造不改变原始游戏内容的权利归属，也不推定这些内容获得额外授权。

## Three.js r128

`src/games/three-r128.js` 使用仓库中已有的 Three.js r128，并保留其原始文件头：

Copyright 2010–2021 Three.js Authors. SPDX-License-Identifier: MIT.

## 弹球

旧弹球入口仅加载外部 `pinball.alula.me` 页面，未包含本地 SpaceCadetPinball 引擎。现已删除该入口与远端下载流程，替换为本地通用 Canvas 弹球。没有复制原版球台、贴图、音轨或原版数据文件。
