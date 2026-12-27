import { ClientRoot as SharedClientRoot } from '@fizz/agent-kit/shell/client-root'
import { ShellChrome } from '@fizz/agent-kit/shell/layout/WorkspaceLayout'
import { desktopChrome } from '../TitleBar'
import { DisplayPickerHost } from '../DisplayPickerHost'

export function ClientRoot() {
  return (
    <ShellChrome.Provider value={desktopChrome}>
      <SharedClientRoot />
      {/* 屏幕共享来源选择：与主界面共用同一套 Dialog / 主题 / 文案 */}
      <DisplayPickerHost />
    </ShellChrome.Provider>
  )
}
