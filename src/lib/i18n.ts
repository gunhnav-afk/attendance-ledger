import { createContext, useContext } from 'react'

export type Lang = 'vi'

export const LANGUAGES: { code: Lang; label: string; short: string; locale: string }[] = [
  { code: 'vi', label: 'Tiếng Việt', short: 'VI', locale: 'vi-VN' },
]

export const hasDictionary = (lang: Lang) => lang === 'vi'

export async function loadDictionary(_lang: Lang): Promise<void> {}

export type Translate = (key: string, params?: Record<string, string | number>) => string

export function translate(_lang: Lang, key: string, params?: Record<string, string | number>): string {
  if (!params) return key
  return key.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  )
}

export type I18nState = { lang: Lang; setLang: (lang: Lang) => void; t: Translate }

const FALLBACK: I18nState = { lang: 'vi', setLang: () => {}, t: (key, params) => translate('vi', key, params) }

export const I18nContext = createContext<I18nState>(FALLBACK)

export function useI18n(): I18nState {
  return useContext(I18nContext)
}
