import { defineConfig } from 'vite'
import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'

export default defineConfig(() => fizzPluginPreset({ root: import.meta.dirname }))
