import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrcaWorkerApi } from 'orca/worker'
import { language, preference, resolveLanguage, setLanguage, tr } from '../src/shared/i18n.ts'
import { english } from '../src/shared/messages.ts'
import { connectWorkerLanguage } from '../src/shared/locale-worker.ts'
import { languagePicker } from '../src/panel/locale-panel.ts'
import { formatDuration, formatFullStamp, formatWait, plural } from '../src/shared/format.ts'
import { statusItems } from '../src/shared/actions.ts'

test('follow the Orca locale unless a specific language is selected', () => {
  for (const tag of ['ru', 'ru-RU', 'RU_ru', ' ru-UA ']) assert.equal(resolveLanguage('auto', tag), 'ru')
  for (const tag of ['en', 'en-US', 'de-DE', 'zh-Hans', 'rubbish']) assert.equal(resolveLanguage('auto', tag), 'en')
  assert.equal(preference('invalid'), 'auto')
  assert.equal(resolveLanguage(undefined, 'ru'), 'ru')
  assert.equal(resolveLanguage('auto', undefined), 'ru')
  assert.equal(resolveLanguage('en', 'ru-RU'), 'en')
  assert.equal(resolveLanguage('ru', 'en-US'), 'ru')
})

test('all English messages preserve the original placeholders', () => {
  const slots = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort()
  for (const [source, translated] of Object.entries(english)) {
    assert.ok(translated.trim().length, source)
    assert.doesNotMatch(translated, /\p{Script=Cyrillic}/u, source)
    assert.deepEqual(slots(translated), slots(source), source)
  }
})

test('only plugin labels are translated, even with text that looks like a placeholder', () => {
  const sample = 'Пример {0} {1} $& / Demo'
  const key = (Object.keys(english) as (keyof typeof english)[]).find(k => k.includes('{0}') && !k.includes('{1}'))!
  for (const lang of ['en', 'ru'] as const) {
    setLanguage(lang)
    assert.equal(tr(key, sample), (lang === 'en' ? english[key] : key).replace('{0}', () => sample))
    assert.ok(languagePicker().includes(lang === 'en' ? 'Match Orca' : 'Как в Orca'))
    assert.ok(languagePicker(true).includes('>' + lang.toUpperCase() + '<'))
  }
})

test('an explicit worker setting wins over the frame, even after a delayed settings read', async () => {
  setLanguage('ru')
  const updates: string[] = []
  const pending: ((value: string) => void)[] = []
  let report!: (locale: unknown) => void
  let change!: (event: { key: string }) => void
  let disposed = 0
  const stop = connectWorkerLanguage({
    panels: {
      handle(key: string, handler: typeof report) {
        assert.equal(key, 'language.sync')
        report = handler
        return { dispose() { disposed++ } }
      }
    },
    settings: {
      get(key: string) {
        assert.equal(key, 'language')
        return new Promise<string>(resolve => pending.push(resolve))
      },
      onDidChange(handler: typeof change) {
        change = handler
        return { dispose() { disposed++ } }
      }
    }
  } as unknown as OrcaWorkerApi, () => updates.push(language()))
  const flush = () => new Promise<void>(resolve => setImmediate(resolve))
  report('ru')
  change({ key: 'language' })
  pending[1]!('en')
  await flush()
  pending[0]!('ru')
  await flush()
  report('ru')
  assert.equal(language(), 'en')
  change({ key: 'language' })
  pending[2]!('auto')
  await flush()
  assert.equal(language(), 'ru')
  report('en')
  report('invalid')
  change({ key: 'other' })
  assert.equal(pending.length, 3)
  assert.equal(language(), 'en')
  change({ key: 'language' })
  stop()
  pending[3]!('ru')
  await flush()
  assert.equal(disposed, 2)
  assert.deepEqual(updates, ['en', 'ru', 'en'])
  setLanguage('ru')
})

test('card time, date, plurals and status bar follow language changes', () => {
  const count = { needsInput: 21, running: 2, review: 1 }
  const date = new Date(2026, 11, 5, 14, 32, 10)
  setLanguage('en')
  assert.equal(tr('Все Маки'), 'All Macs')
  assert.equal(formatDuration(90_000), '1 min 30 sec')
  assert.equal(formatFullStamp(date, date), '5 Dec 14:32:10')
  assert.equal(formatWait(240_000), 'Waiting 4 min')
  assert.equal(plural(21, 'one', 'few', 'many'), 'many')
  const items = statusItems(count, 'all', 0)
  assert.equal(items.input.text, '21 waiting')
  assert.doesNotMatch(items.main.tooltip, /[А-Яа-яЁё]/)
  setLanguage('ru')
  assert.equal(formatDuration(90_000), '1 мин 30 с')
  assert.equal(statusItems(count, 'all', 0).input.text, '21 ждёт')
  assert.equal(formatFullStamp(date, date), '5 дек. 14:32:10')
})
