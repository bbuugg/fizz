/** 桌面挂件选项类型（插件清单与界面共用）。 */

export interface DesktopWidgetOptions {
  defaultSize?: { width: number; height: number }
  transparent?: boolean
  alwaysOnTop?: boolean
  draggable?: boolean
  resizable?: boolean
  clickThrough?: 'auto' | 'always' | 'never'
}
