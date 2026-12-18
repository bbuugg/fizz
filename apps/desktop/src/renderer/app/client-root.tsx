import { ClientRoot as SharedClientRoot } from '@fizz/agent-kit/shell/client-root'
import { ShellChrome } from '@fizz/agent-kit/shell/layout/WorkspaceLayout'
import { desktopChrome } from '../TitleBar'

export function ClientRoot() {
  return (
    <ShellChrome.Provider value={desktopChrome}>
      <SharedClientRoot />
    </ShellChrome.Provider>
  )
}
