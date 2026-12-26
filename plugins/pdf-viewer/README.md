# PDF 预览

使用随插件打包的 PDF.js 预览 PDF；工作区文件预览与独立打开共用阅读器，不依赖浏览器内置 PDF 阅读器或外部 CDN。

## 阅读模式

- **单页**（默认）：一次显示一页，通过上一页、下一页或输入页码翻页。
- **连续**：各页纵向排列，滚动自动更新当前页码，也可以输入页码跳转。点击工具栏的「单页／连续」按钮切换，保留当前页。
- 两种模式均支持缩放、适应宽度、重新读取和下载；阅读模式仅保留在当前面板中，不修改全局默认设置。

连续模式为各页保留轻量占位，仅在距离滚动视口约 400px 内加载和绘制页面；离屏时取消绘制并释放画布。未加载页面先采用标准纸张比例，混合尺寸文档首次阅读时占位高度会校正。高 DPI 与高倍缩放时限制单页画布为约 800 万像素，避免内存无限增长；PDF 文件本身仍由现有读取链路整体加载，不代表流式读取。

## Reading modes

The toolbar switches between **Single page** (default) and vertical **Continuous** reading while keeping the current page. Both modes support page navigation, zoom, fit width and download. Continuous mode renders only pages near the scroll viewport and releases offscreen canvases. Unvisited pages use estimated dimensions until loaded, so mixed-size documents may adjust on first viewing. Canvas resolution is capped to bound memory use; the PDF file itself is still loaded in full.
