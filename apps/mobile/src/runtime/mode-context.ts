import { createContext, useContext } from 'react'
import type { MobileRuntimeMode } from './mode'

export interface MobileRuntimeModeController {
  mode: MobileRuntimeMode
  switching: boolean
  localAvailable: boolean
  error?: string
  switchMode: (mode: MobileRuntimeMode) => Promise<void>
}

export const MobileRuntimeModeContext = createContext<MobileRuntimeModeController | null>(null)

export function useMobileRuntimeMode(): MobileRuntimeModeController | null {
  return useContext(MobileRuntimeModeContext)
}
