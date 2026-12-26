import type { Plugin, UserConfig } from 'vite'

export interface FizzPluginPresetOptions {
  root?: string
  id?: string
  entry?: string
}
export function fizzPluginPreset(options?: FizzPluginPresetOptions): Promise<UserConfig>
export function hostShimPlugin(): Promise<Plugin>
export function isHostUiModule(id: string): boolean
export function isHostIconModule(id: string): boolean
export function readPluginId(dir: string): string
export function validateBundle(file: string, label: string): string
export function wrapBundle(id: string, code: string, css?: string): string
export const HOST_UI_GLOBAL: string
export const HOST_ICONS_GLOBAL: string
export const PLUGIN_BUILD_DEFINE: Record<string, string>
export const PLUGIN_ROLLUP_OPTIONS: {
  external(id: string): boolean
  output: { globals(id: string): string }
}
