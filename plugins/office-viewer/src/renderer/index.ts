/** 此模块只在 sandbox="allow-scripts" 的不透明源 iframe 执行，不引入宿主 API。 */
import { renderAsync } from 'docx-preview'
import ExcelJS from 'exceljs'
import { init } from 'pptx-preview'
import { cellText, columnName, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS, SHEET_PAGE_ROWS, safeColor, validateOfficeArchive, type OfficeFormat } from '../shared/office'
import { translator } from '../locales'
import { mergedCellPlacement } from '../shared/sheet-layout'
import { movePage, readNavigationCommand, type NavigationBridge, type NavigationCommand } from '../shared/navigation'

import { acceptsOfficeConnection } from '../shared/connection'

declare global {
  var __OFFICE_PARENT_ORIGIN__: string
  var __OFFICE_CONNECT_TOKEN__: string
}
const root = document.getElementById('content')!
let connected = false

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}
async function spreadsheet(bytes: ArrayBuffer, language: string, navigation: NavigationBridge): Promise<void> {
  const tr = translator(language)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0])
  const sheets = workbook.worksheets.filter((sheet) => sheet.state === 'visible')
  if (!sheets.length) { root.append(element('p', tr('sheet.empty'))); return }
  let current = sheets[0]!
  let page = 0
  const holder = element('div')
  holder.className = 'sheet-scroll'
  root.append(holder)

  const renderSheet = (): void => {
    const total = Math.min(current.rowCount, MAX_SHEET_ROWS)
    const columns = Math.min(current.columnCount, MAX_SHEET_COLUMNS)
    const start = page * SHEET_PAGE_ROWS + 1
    const end = Math.min(total, start + SHEET_PAGE_ROWS - 1)
    const table = element('table')
    const caption = element('caption', current.name)
    table.append(caption)
    const thead = element('thead')
    const header = element('tr')
    header.append(element('th', '#'))
    for (let c = 1; c <= columns; c++) {
      const th = element('th', columnName(c)); th.scope = 'col'; header.append(th)
    }
    thead.append(header); table.append(thead)
    const body = element('tbody')
    const merges = new Map<string, { rows: number; columns: number }>()
    for (const range of current.model.merges ?? []) {
      const [from, to] = range.split(':')
      if (!from || !to) continue
      const a = current.getCell(from); const b = current.getCell(to)
      merges.set(from, { rows: Number(b.row) - Number(a.row) + 1, columns: Number(b.col) - Number(a.col) + 1 })
    }
    for (let r = start; r <= end; r++) {
      const row = current.getRow(r)
      const trNode = element('tr')
      const rowHeader = element('th', String(r)); rowHeader.scope = 'row'; trNode.append(rowHeader)
      for (let c = 1; c <= columns; c++) {
        const cell = row.getCell(c)
        const master = cell.master
        const merge = merges.get(master.address)
        const placement = cell.isMerged ? mergedCellPlacement({
          row: r, column: c, masterRow: Number(master.row), masterColumn: Number(master.col),
          rows: merge?.rows ?? 1, columns: merge?.columns ?? 1,
          firstVisibleRow: start, lastVisibleRow: end, lastVisibleColumn: columns
        }) : { rowSpan: 1, colSpan: 1 }
        if (!placement) continue
        const td = element('td', cellText(cell.value))
        td.rowSpan = placement.rowSpan
        td.colSpan = placement.colSpan
        const font = cell.font
        if (font?.bold) td.style.fontWeight = 'bold'
        if (font?.italic) td.style.fontStyle = 'italic'
        if (font?.size) td.style.fontSize = `${Math.min(32, Math.max(8, font.size))}pt`
        const color = safeColor(font?.color?.argb)
        if (color) td.style.color = color
        const fill = cell.fill
        const background = fill?.type === 'pattern' && safeColor(fill.fgColor?.argb)
        if (background) td.style.backgroundColor = background
        const align = cell.alignment?.horizontal
        if (align === 'left' || align === 'right' || align === 'center') td.style.textAlign = align
        trNode.append(td)
      }
      body.append(trNode)
    }
    table.append(body)
    holder.replaceChildren(table)
    holder.scrollTop = 0
    navigation.publish({ page: page + 1, totalPages: Math.max(1, Math.ceil(total / SHEET_PAGE_ROWS)), sheets: sheets.map((sheet) => sheet.name), sheetIndex: sheets.indexOf(current) })
  }
  navigation.onCommand((command) => {
    if (command.type === 'sheet') {
      const next = sheets[command.index]
      if (!next) return
      current = next
      page = 0
    } else {
      page = movePage(page, Math.ceil(Math.min(current.rowCount, MAX_SHEET_ROWS) / SHEET_PAGE_ROWS), command.direction)
    }
    renderSheet()
  })
  renderSheet()
}

async function presentation(bytes: ArrayBuffer, navigation: NavigationBridge): Promise<void> {
  const viewport = element('div'); viewport.className = 'slides'
  root.append(viewport)
  const viewer = init(viewport, { width: 960, height: 540, mode: 'slide' })
  await viewer.load(bytes)
  if (viewer.slideCount > 200) throw new Error('limit.slides')
  let index = 0
  const show = (): void => {
    viewport.replaceChildren()
    // init 创建的 wrapper 会被渲染器持有，翻页只清除它的内容。
    viewport.append(viewer.wrapper)
    viewer.wrapper.replaceChildren()
    viewer.renderSingleSlide(index)
    navigation.publish({ page: viewer.slideCount ? index + 1 : 0, totalPages: viewer.slideCount, sheets: [], sheetIndex: 0 })
  }
  navigation.onCommand((command) => {
    if (command.type !== 'page' || !viewer.slideCount) return
    index = movePage(index, viewer.slideCount, command.direction)
    show()
  })
  if (viewer.slideCount) show()
  window.addEventListener('unload', () => viewer.destroy(), { once: true })
}

async function render(bytes: ArrayBuffer, format: OfficeFormat, language: string, navigation: NavigationBridge): Promise<void> {
  validateOfficeArchive(new Uint8Array(bytes), format)
  root.replaceChildren()
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
  if (format === 'docx') {
    await renderAsync(bytes, root, undefined, {
      className: 'office-docx', inWrapper: true, useBase64URL: true,
      renderAltChunks: false, renderComments: false, renderChanges: false,
      ignoreFonts: true, breakPages: true
    })
  } else if (format === 'xlsx') await spreadsheet(bytes, language, navigation)
  else await presentation(bytes, navigation)
}

// 禁用文档超链接导航；正文保持可原生选择和复制。所有图片 / 字体仅限内嵌资源。
document.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('a')) event.preventDefault()
}, true)

window.addEventListener('message', function connect(event: MessageEvent) {
  if (connected || !acceptsOfficeConnection(event, parent, globalThis.__OFFICE_PARENT_ORIGIN__, globalThis.__OFFICE_CONNECT_TOKEN__)) return
  if (event.data?.type !== 'office:connect' || !event.ports[0]) return
  connected = true
  window.removeEventListener('message', connect)
  const port = event.ports[0]
  let started = false
  let ready = false
  let navigate: ((command: NavigationCommand) => void) | null = null
  const navigation: NavigationBridge = {
    publish: (state) => port.postMessage({ type: 'navigation', state }),
    onCommand: (handler) => { navigate = handler }
  }
  port.onmessage = async (message: MessageEvent) => {
    const data = message.data
    if (started) {
      const command = readNavigationCommand(data)
      if (command && ready) {
        try { navigate?.(command) }
        catch {
          ready = false
          root.replaceChildren()
          port.postMessage({ type: 'error', key: 'error.parse' })
        }
      }
      return
    }
    // 文档仍只接收一次；此后的消息仅允许翻页／切换工作表。
    started = true
    if (!(data?.bytes instanceof ArrayBuffer) || !['docx', 'xlsx', 'pptx'].includes(data.format)) {
      port.postMessage({ type: 'error', key: 'error.format' }); return
    }
    try {
      await render(data.bytes, data.format, data.language === 'en' ? 'en' : 'zh', navigation)
      ready = true
      port.postMessage({ type: 'ready' })
    } catch (error) {
      root.replaceChildren()
      port.postMessage({ type: 'error', key: error instanceof Error ? error.message : 'error.parse' })
    }
  }
  port.start()
  port.postMessage({ type: 'connected' })
})
