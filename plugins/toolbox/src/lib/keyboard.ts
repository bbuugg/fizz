/** 只捕获测试区内普通按键；Tab、Escape 和宿主快捷键继续交给工作台。 */
export function shouldCaptureKeyboardKey(event: { key: string; ctrlKey: boolean; metaKey: boolean }, inside: boolean): boolean {
  return inside && !event.ctrlKey && !event.metaKey && event.key !== 'Tab' && event.key !== 'Escape'
}
