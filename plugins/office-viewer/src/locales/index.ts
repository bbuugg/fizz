import { zh } from './zh'
import { en } from './en'
export const messages = { zh, en }
export type MessageKey = keyof typeof zh
export function translator(language: string) {
  return (key: MessageKey): string => language === 'en' ? en[key] : zh[key]
}
