import { useSyncExternalStore } from 'react'
import { Languages } from 'lucide-react'
import ru from './ru.json'
import { systemMessage } from './localize'

export type Language = 'en' | 'ru'
type Message = keyof typeof ru
type Params = Record<string, string | number | undefined>
export type Translate = (key: Message, values?: Params) => string
export function translate(language: Language, key: Message) {
  return language === 'ru' ? ru[key] : key
}

// The preference belongs to this browser, never to the shared workspace.
const key = 'flockwork.language'
const listeners = new Set<() => void>()
let language: Language = localStorage.getItem(key) === 'ru' ? 'ru' : 'en'
document.documentElement.lang = language
export const getLanguage = () => language
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function applyLanguage(next: Language) {
  if (next === language) return
  language = next
  document.documentElement.lang = next
  for (const notify of listeners) notify()
}
window.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) applyLanguage(event.newValue === 'ru' ? 'ru' : 'en')
})

function locale(lang: Language) {
  const tr: Translate = (key, values) => {
    const text = translate(lang, key)
    return values ? text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? '')) : text
  }
  const dates = new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
  function fileSize(n: number) {
    if (n < 1024) return n + ' ' + tr('B')
    if (n < 1024 * 1024) return Math.ceil(n / 1024) + ' ' + tr('KB')
    return (
      (n / 1024 / 1024).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) +
      ' ' +
      tr('MB')
    )
  }
  return { lang, tr, system: (value?: string) => systemMessage(lang, value), time: dates.format, fileSize }
}
const locales = { en: locale('en'), ru: locale('ru') }
export function useI18n() {
  return locales[useSyncExternalStore(subscribe, getLanguage)]
}

export function LanguageSwitch() {
  const { lang, tr } = useI18n()
  return (
    <div className="language-switch" role="group" aria-label={tr('Language')}>
      <span>
        <Languages size={17} />
        {tr('Language')}
      </span>
      {(['en', 'ru'] as const).map((code) => {
        const title = code === 'en' ? 'English' : 'Русский'
        return (
          <button
            key={code}
            type="button"
            lang={code}
            aria-label={title}
            title={title}
            aria-pressed={lang === code}
            onClick={() => {
              localStorage.setItem(key, code)
              applyLanguage(code)
            }}
          >
            {code.toUpperCase()}
          </button>
        )
      })}
    </div>
  )
}
