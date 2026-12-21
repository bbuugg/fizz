// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。

/**
 * 「待发送」列表（队列 + 插话合成一张，见 `QueuedMessages`）的规矩：
 *
 * - **固定高度 + 内部滚动**：不管几条都是同一块高（`LIST_HEIGHT_CLASS`），多了自己滚 ——
 *   消息条跟着往上顶会把输入框和发送钮挤出屏幕，那种抖动比滚动更难接受。
 * - **可拖拽排序**（抓左侧那颗把手上下拖）：数组顺序就是顺序。队列决定「本轮结束后
 *   依次发」的顺序，插话决定「下一个工具步骤边界谁先被消费」——两种行**各自一组**，
 *   拖拽类型不同，跨组不互相接受（没有语义）。
 *   指示器**只有一种**（拖拽把手），不按设备分叉成「桌面把手 / 触屏 ↑↓」—— 两套指示器并排
 *   会让「怎么拖」在换设备后整个变样。触屏上 HTML5 后端起不动（浏览器不给 touch 派发
 *   `dragstart`），那一路由把手自己扛：指针捕获 + 「指针下是哪一行就插到哪一行前」，
 *   规则与桌面 `hover` 完全一致（见 `SortableRow`）。
 *   **`SortableRow` 是共享组件**（`shared/components/SortableRow`，manager 来自 `app-shell`
 *   的根 provider）：队列 / 插话两组行，以及「快捷功能」管理弹窗都用它，排序交互因此
 *   天然一致；差别只在正文与右边的按钮各自属于哪个列表。
 * - 各图标的说明走 Tooltip（`./ui/tooltip`，不用原生 title），正文默认**一行**、超出部分
 *   截断；截断时点击正文弹 Dialog 看全文（手机上没法悬停，也不能就地展开把列表挤走）。
 *   见 `ExpandableRowText`。
 */
/**
 * 待发送列表（队列 + 插话共用）的固定高度：约 3 条多。别改成 `max-h-" + 内容高度`：
 * 高度跟着条数变 = 输入框被顶得上下跳，Enter 之后尤其明显。
 */
export const LIST_HEIGHT_CLASS = "max-h-[104px]";

/** 两类消息切换不能因为字号、行距、附件或 spinner 改变高度。 */
export const PENDING_ROW_CLASS = 'h-8 min-h-8 shrink-0 py-0';
export const PENDING_TEXT_CLASS = 'text-sm leading-5 text-muted-foreground';
