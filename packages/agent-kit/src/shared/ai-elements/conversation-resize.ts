/** 视口重排时是否需要在绘制前同步落底。 */
export function shouldPinOnResize(paused: boolean, widthChanged: boolean, previousHeight: number, height: number): boolean {
  // 队列、附件可能一次挤掉几百像素，布局后的离底距离已经不能代表用户的滚动意图。
  return !paused && height > 0 && (widthChanged || height < previousHeight)
}
