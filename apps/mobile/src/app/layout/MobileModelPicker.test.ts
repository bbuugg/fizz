/** 防回归：模型选择器的底部抽屉只存在于 mobile 组件，不把平台判断塞回共享 Web 组件。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (url: URL) => readFileSync(url, 'utf8').replace(/\r\n/g, '\n')
const mobilePicker = read(new URL('./MobileModelPicker.tsx', import.meta.url))
const sharedPicker = read(
  new URL('../../../../../packages/agent-kit/src/features/chat/ModelPicker.tsx', import.meta.url)
)
const mobilePickerPanel = read(new URL('../../ui/picker-panel.tsx', import.meta.url))
const sharedPanel = read(new URL('../../../../../packages/ui/src/picker-panel.tsx', import.meta.url))
const viteConfig = read(new URL('../../../vite.config.ts', import.meta.url))

describe('mobile model picker', () => {
  it('uses a mobile-only Dialog drawer implementation', () => {
    expect(mobilePicker).toContain('<Dialog open={open} onOpenChange={handleOpenChange}>')
    expect(mobilePicker).toContain('drawer={isMobile}')
    expect(mobilePickerPanel).toContain('<DialogContent')
    expect(mobilePickerPanel).toContain('showCloseButton={false}')
    expect(mobilePickerPanel).toContain('h-[min(82dvh,48rem)]')
    expect(mobilePickerPanel).toContain('pb-[calc(var(--safe-area-inset-bottom,0px)+1.5rem)]')
    expect(mobilePicker).toContain('min-h-14 items-center gap-1')
    expect(mobilePicker).toContain('{icon ? <span className="-ml-1 flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span> : null}')
    expect(mobilePicker).toContain('centered && \'absolute inset-x-14 text-center\'')
    expect(mobilePicker).toContain('[&_button_svg]:size-4')
    expect(mobilePicker).toContain("centered />")
  })

  it('routes mobile model picker imports to the local component without changing web behavior', () => {
    expect(viteConfig).toContain('src/app/layout/MobileModelPicker.tsx')
    expect(sharedPicker).not.toContain('DialogTrigger')
    expect(sharedPicker).not.toContain('drawer={isMobile}')
  })

  it('scrolls the selected model into view in both mobile and shared picker lists', () => {
    expect(mobilePicker).toContain('scrollToCurrent className={columns ?')
    expect(mobilePicker).toContain('scrollToKey={selectedKey}')
    expect(mobilePickerPanel).toContain('[data-current-key]')
    expect(sharedPanel).toContain('[data-current-key]')
    expect(sharedPanel).toContain('scrollToCurrent = false')
  })

  it('tightens header action buttons and gives Agent rows the same 32px height as model rows', () => {
    expect(mobilePickerPanel).toContain('cursor-pointer gap-2.5 rounded-lg px-2.5 py-1.5 text-sm')
    expect(mobilePicker).toContain('items-center gap-0 [&_button]:relative [&_button]:flex [&_button]:size-9')
    expect(mobilePicker).toContain('<span className="flex items-center gap-0">')
    expect(mobilePicker).toContain('icon={builtinIcon()}\n                value="group:builtin"\n                className="h-8"')
    expect(mobilePicker).toContain('icon={presetIcon(agent)}\n                      value={`group:acp:${agent.id}`}\n                      className="h-8"')
    expect(mobilePickerPanel).toContain('py-1.5 text-sm')
  })
})
