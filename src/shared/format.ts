// Времена, числа и подписи карточек — перенос client/tasks/cards/format.ts из Better Paseo
// (MIT, © 2026 ABorakati) на русский язык. Чистые функции: их делят панель, воркер и тесты.

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const THINKING_LABELS = new Map([
  ['none', 'n'], ['minimal', 'min'], ['low', 'l'], ['medium', 'm'],
  ['high', 'h'], ['xhigh', 'xh'], ['extra high', 'xh'], ['max', 'max']
])

/** Короткая метка усилия рядом с моделью; подсказки сохраняют полное имя. */
export function formatThinkingLevel(label: string): string {
  return THINKING_LABELS.get(label.trim().toLowerCase()) ?? label
}

/** Идущий ход: «45 с», «12 мин 30 с», «1 ч 5 мин». */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / SECOND))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return minutes > 0 ? `${hours} ч ${minutes} мин` : `${hours} ч`
  if (minutes > 0) return seconds > 0 ? `${minutes} мин ${seconds} с` : `${minutes} мин`
  return `${seconds} с`
}

/** Целые минуты: «30 с», «4 мин», «1 ч 5 мин». */
function coarse(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < MINUTE) return `${Math.floor(safe / SECOND)} с`
  const minutes = Math.floor(safe / MINUTE)
  if (minutes < 60) return `${minutes} мин`
  const rest = minutes % 60
  return rest > 0 ? `${Math.floor(minutes / 60)} ч ${rest} мин` : `${Math.floor(minutes / 60)} ч`
}

/** Ожидание без слова «ждёт» (рядом уже значок часов): «4 мин». */
export function formatWaitLength(ms: number): string {
  return coarse(ms)
}

/** Подсказка: «Ждёт уже 4 мин». */
export function formatWaited(ms: number): string {
  return `Ждёт уже ${coarse(ms)}`
}

/** Сколько ждёт запрос: «Ждёт 4 мин». */
export function formatWait(ms: number): string {
  return `Ждёт ${coarse(ms)}`
}

/** Округлённая длина последнего хода: «~8 мин»; не меньше минуты. */
export function formatApprox(ms: number): string {
  const minutes = Math.max(1, Math.round(Math.max(0, ms) / MINUTE))
  const body = minutes < 60 ? `${minutes} мин` : minutes % 60 ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : `${minutes / 60} ч`
  return `~${body}`
}

/** Как давно: «только что», «5 мин назад», «3 ч назад», «2 дн. назад». */
export function formatRelative(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < MINUTE) return 'только что'
  if (safe < HOUR) return `${Math.floor(safe / MINUTE)} мин назад`
  if (safe < DAY) return `${Math.floor(safe / HOUR)} ч назад`
  return `${Math.floor(safe / DAY)} дн. назад`
}

const pad = (value: number) => String(value).padStart(2, '0')

/** Начало хода по местному времени: «14:32» сегодня, «20.10 14:32» в другой день. */
export function formatClockTime(at: number, now: number): string {
  const date = new Date(at)
  const today = new Date(now)
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const sameDay =
    date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
  if (sameDay) return time
  const year = date.getFullYear() === today.getFullYear() ? '' : `.${date.getFullYear()}`
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}${year} ${time}`
}

/** Полная отметка: «5 дек. 14:32:10», с годом, если не этот. */
export function formatFullStamp(at: Date, now: Date = new Date()): string {
  const months = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.']
  const year = at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`
  return `${at.getDate()} ${months[at.getMonth()]}${year} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
}

/** Короткая отметка для строки с названием: без секунд, без года в этом году. */
export function formatFooterStamp(at: Date, now: Date = new Date()): string {
  const sameDay = at.toDateString() === now.toDateString()
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  if (sameDay) return time
  const year = at.getFullYear() === now.getFullYear() ? '' : `.${at.getFullYear()}`
  return `${pad(at.getDate())}.${pad(at.getMonth() + 1)}${year} ${time}`
}

/** Миллисекунды с ISO-времени; null без него или для нечитаемого. */
export function since(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null
  const at = Date.parse(iso)
  return Number.isNaN(at) ? null : now - at
}

function trimDecimalZeros(text: string): string {
  return text.replace(/0+$/, '').replace(/\.$/, '')
}

/** Токены: «950», «182k», «1M», «1.2M», «1.25M». */
export function formatTokens(count: number): string {
  if (count >= 1e6) return `${trimDecimalZeros((count / 1e6).toFixed(2))}M`
  if (count >= 1e3) return `${Math.round(count / 1e3)}k`
  return String(Math.round(count))
}

/** Крупное число в три знака: 812k, 15.3M, 32M, 1.23B. */
export function formatTokenTotal(count: number): string {
  for (const [unit, size] of [['B', 1e9], ['M', 1e6], ['k', 1e3]] as const) {
    if (count >= size * 0.9995) {
      const scaled = count / size
      const text = scaled >= 99.95 ? String(Math.round(scaled)) : scaled >= 9.995 ? scaled.toFixed(1) : scaled.toFixed(2)
      return `${trimDecimalZeros(text)}${unit}`
    }
  }
  return String(Math.round(count))
}

export function formatCost(usd: number): string {
  return `$${usd.toFixed(2)}`
}

export type ContextTone = 'normal' | 'warning' | 'danger'

/** Цвет кольца контекста: выше 80% — предупреждение, выше 90% — опасно. */
export function contextTone(ratio: number): ContextTone {
  if (ratio > 0.9) return 'danger'
  if (ratio > 0.8) return 'warning'
  return 'normal'
}

export function contextRatio(context: { usedTokens: number; maxTokens: number } | null): number | null {
  if (!context || !(context.maxTokens > 0)) return null
  return Math.min(1, Math.max(0, context.usedTokens / context.maxTokens))
}

/** Домашняя папка как «~». */
export function tildePath(path: string, home?: string): string {
  if (!home || !path.startsWith(home)) return path
  const rest = path.slice(home.length)
  return rest === '' ? '~' : rest.startsWith('/') ? `~${rest}` : path
}

/** «1 подзадача», «2 подзадачи», «5 подзадач». */
export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

/** Узнаваемые ошибки коротко (подробности целиком — в «Подробнее»), как formatCardError у Paseo. */
export function formatCardError(error: string, provider: string): string {
  const text = error.trim()
  const claude = provider === 'claude' ? 'Claude: ' : ''
  if (/monthly spend limit|org.s monthly usage limit|spend_limit_exceeded/i.test(text)) return `${claude}достигнут лимит расходов`
  if (/weekly limit/i.test(text)) return `${claude}недельный лимит исчерпан`
  if (/session limit|usage limit reached|usage_limit_exceeded|5-hour limit|out of extra usage|individual quota reached/i.test(text)) return `${claude}лимит использования исчерпан`
  if (/credit balance is too low|credit_balance_exhausted/i.test(text)) return `${claude}на счёте мало средств`
  if (/insufficient_quota/i.test(text)) return `${claude}недостаточно квоты`
  if (/rate_limit_exceeded|rate_limit_error|rate limit (?:reached|exceeded)|too many requests/i.test(text)) return `${claude}слишком много запросов`
  if (/context_length_exceeded|context window (?:is )?(?:full|exceeded)|prompt is too long|maximum context length/i.test(text)) return `${claude}контекст переполнен`
  if (/invalid api key|authentication_error|authentication failed|unauthorized|please authenticate|token_expired|\b(?:http|status|api error:)\s*401\b/i.test(text)) return `${claude}нужно войти заново или проверить ключ API`
  if (/permission_error|permission denied|forbidden|access denied|\b(?:http|status|api error:)\s*403\b/i.test(text)) return `${claude}нет доступа`
  if (/model_not_found|resource_not_found|model (?:is )?(?:not found|unavailable)/i.test(text)) return 'Модель или ресурс недоступны'
  if (/request_timeout|api.?timeout|timed? ?out|connection_failed|connection (?:closed|failed|refused|reset)|network error|econnreset|econnrefused|enotfound/i.test(text)) return 'Нет связи или истекло время ожидания'
  if (/overloaded_error|server_overloaded|(?:api error:|http|status)\s*(?:500|502|503|504|529)\b/i.test(text)) return provider === 'claude' ? 'Claude временно недоступен' : 'Сервис временно недоступен'
  return text
}
